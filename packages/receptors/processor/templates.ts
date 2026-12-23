import type { Entry } from "@loglane/telemetry/models";

// A message's template: the message with its variable parts replaced by placeholders, so events that differ
// only in ids, numbers, addresses or quoted values share one. It is worked out for each event on its own,
// with no state shared between events, so every ingest worker gives the same template for the same text.
// The Patterns view groups events by it; the query merges templates that still differ in a word.
//
// One pass over the first line: it is split into tokens on whitespace, quoted text is one token, and each
// token is classified. The pass reads each character a bounded number of times and runs no regular
// expression with backtracking, so its cost is linear in the (capped) length of the line.

const MAX_INPUT_CHARS = 2048;
const MAX_TEMPLATE_CHARS = 512;

// What a logger sends as the message's own template, when it sends one: .NET's ILogger
// (`{OriginalFormat}`), Serilog's OpenTelemetry sink (`message_template.text`) and loggers that
// name it plainly. The logger's template is exact, so it is used as it is.
const TEMPLATE_ATTRIBUTES = ["{OriginalFormat}", "message_template.text", "message.template", "messageTemplate", "message_template"] as const;

export function loggerTemplate(entry: Entry): string | undefined {
  const source = entry._source && typeof entry._source === "object" ? (entry._source as Record<string, unknown>) : undefined;
  for (const name of TEMPLATE_ATTRIBUTES) {
    const value = entry[name] ?? source?.[name];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, MAX_TEMPLATE_CHARS);
  }
  return undefined;
}

// Fills `_messageTemplate` and `_errorTemplate` when the event has a message or an error and no template yet.
export function annotateTemplates(entry: Entry): void {
  if (!entry._messageTemplate && typeof entry._message === "string" && entry._message) {
    entry._messageTemplate = loggerTemplate(entry) ?? (messageTemplate(entry._message) || undefined);
  }
  if (!entry._errorTemplate && typeof entry._error === "string" && entry._error) {
    entry._errorTemplate = messageTemplate(entry._error) || undefined;
  }
}

enum Char {
  Tab = 9,
  NewLine = 10,
  Return = 13,
  Space = 32,
  DoubleQuote = 34,
  SingleQuote = 39,
  Backtick = 96,
}

export function messageTemplate(message: string): string {
  const template = messageTokens(message)
    .map((token) => token.template)
    .join(" ");
  return template.length > MAX_TEMPLATE_CHARS ? template.slice(0, MAX_TEMPLATE_CHARS) : template;
}

// One word of a message: its text as written and its template. A message and its template have the same
// words in the same order, so the query can read what each placeholder stood for (`raw`).
export type MessageToken = { raw: string; template: string };

export function messageTokens(message: string): MessageToken[] {
  const text = message.length > MAX_INPUT_CHARS ? message.slice(0, MAX_INPUT_CHARS) : message;
  const out: MessageToken[] = [];
  let length = 0;
  let i = 0;
  const n = text.length;
  const push = (raw: string, template: string) => {
    out.push({ raw, template });
    length += template.length + 1;
  };

  while (i < n && length < MAX_TEMPLATE_CHARS) {
    const code = text.charCodeAt(i);
    if (code === Char.NewLine || code === Char.Return) break;
    if (code === Char.Space || code === Char.Tab) {
      i++;
      continue;
    }
    // Quoted text is a value however many words it holds. A single quote opens a value only when it closes
    // before the next space, so "doesn't" stays a word.
    if (code === Char.DoubleQuote || code === Char.Backtick || code === Char.SingleQuote) {
      const close = closingQuote(text, i, code);
      if (close > i) {
        const quote = text[i] as string;
        // Punctuation right after the closing quote ("…", or "…".) stays with the token.
        let end = close + 1;
        while (end < n && isTrailingPunctuation(text.charCodeAt(end))) end++;
        push(text.slice(i, end), `${quote}<str>${quote}${text.slice(close + 1, end)}`);
        i = end;
        continue;
      }
    }
    let end = i;
    while (end < n) {
      const c = text.charCodeAt(end);
      if (c === Char.Space || c === Char.Tab || c === Char.NewLine || c === Char.Return) break;
      end++;
    }
    const raw = text.slice(i, end);
    push(raw, classifyToken(raw));
    i = end;
  }
  return out;
}

function closingQuote(text: string, start: number, quote: number): number {
  for (let j = start + 1; j < text.length; j++) {
    const c = text.charCodeAt(j);
    if (c === quote) return j;
    if (c === Char.NewLine || c === Char.Return) return -1;
    if (quote === Char.SingleQuote && (c === Char.Space || c === Char.Tab)) return -1;
  }
  return -1;
}

function isLeadingPunctuation(c: number): boolean {
  // ( [ { <
  return c === 40 || c === 91 || c === 123 || c === 60;
}

function isTrailingPunctuation(c: number): boolean {
  // ) ] } > , ; : . ! ?
  return c === 41 || c === 93 || c === 125 || c === 62 || c === 44 || c === 59 || c === 58 || c === 46 || c === 33 || c === 63;
}

const isDigit = (c: number) => c >= 48 && c <= 57;
const isHexLetter = (c: number) => (c >= 97 && c <= 102) || (c >= 65 && c <= 70);
const isLetter = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90);

// Classifies one whitespace-free token. Brackets and trailing punctuation are kept around the core, so
// `(id=42),` becomes `(id=<n>),`.
export function classifyToken(token: string): string {
  let start = 0;
  let end = token.length;
  while (start < end && isLeadingPunctuation(token.charCodeAt(start))) start++;
  while (end > start && isTrailingPunctuation(token.charCodeAt(end - 1))) end--;
  if (start === end) return token;
  const core = token.slice(start, end);
  return token.slice(0, start) + classifyCore(core) + token.slice(end);
}

function classifyCore(core: string): string {
  const scheme = core.indexOf("://");
  if (scheme > 0 && isWord(core, 0, scheme)) return "<url>";
  const at = core.indexOf("@");
  if (at > 0 && core.indexOf(".", at) > at + 1) return "<email>";
  if (isUuid(core)) return "<uuid>";
  if (isIp(core)) return "<ip>";
  // key=value pairs (logfmt and friends): the key is kept, the value is classified.
  const equals = core.indexOf("=");
  if (equals > 0 && equals < core.length - 1 && isWord(core, 0, equals)) return `${core.slice(0, equals + 1)}${classifyValue(core.slice(equals + 1))}`;
  return classifyValue(core);
}

// A value: a hex literal, a long id, a number with its unit, or a word whose digit runs are masked.
function classifyValue(value: string): string {
  // A path is classified a segment at a time: `/orders/9f86d081884c7d65/items` is `/orders/<id>/items`.
  if (value.includes("/")) return value.split("/").map(classifySegment).join("/");
  return classifySegment(value);
}

function classifySegment(value: string): string {
  if (!value) return value;
  if (value.length > 2 && value.charCodeAt(0) === 48 && (value[1] === "x" || value[1] === "X") && isHex(value, 2, value.length)) return "<hex>";
  // A name joined by `-` or `_` that holds a word (`send-receipt-10400`, `cus_k2j3h4x9`) is classified a part
  // at a time, so the words stay; one with no word in it (`4bf9-22ac-91`) is a single id.
  if (hasJoinedWord(value))
    return value
      .split(/([-_])/)
      .map((part) => (part === "-" || part === "_" ? part : classifySegment(part)))
      .join("");
  if (isLongId(value)) return "<id>";
  if (isNumberWithUnit(value)) return value.replace(NUMBER_PREFIX, "<n>");
  return maskDigitRuns(value);
}

const NUMBER_PREFIX = /^[-+]?\d+(?:[.,]\d+)*/;

function isWord(text: string, from: number, to: number): boolean {
  if (to <= from) return false;
  for (let j = from; j < to; j++) {
    const c = text.charCodeAt(j);
    if (!(isLetter(c) || isDigit(c) || c === 95 || c === 45 || c === 46)) return false;
  }
  return true;
}

function isHex(text: string, from: number, to: number): boolean {
  if (to <= from) return false;
  for (let j = from; j < to; j++) {
    const c = text.charCodeAt(j);
    if (!(isDigit(c) || isHexLetter(c))) return false;
  }
  return true;
}

function isUuid(text: string): boolean {
  if (text.length !== 36) return false;
  for (let j = 0; j < 36; j++) {
    const c = text.charCodeAt(j);
    if (j === 8 || j === 13 || j === 18 || j === 23) {
      if (c !== 45) return false;
    } else if (!(isDigit(c) || isHexLetter(c))) return false;
  }
  return true;
}

// IPv4 with an optional port.
function isIp(text: string): boolean {
  let parts = 0;
  let digits = 0;
  let j = 0;
  for (; j < text.length; j++) {
    const c = text.charCodeAt(j);
    if (isDigit(c)) {
      if (++digits > 3) return false;
    } else if (c === 46) {
      if (digits === 0) return false;
      parts++;
      digits = 0;
    } else break;
  }
  if (digits === 0 || parts !== 3) return false;
  if (j === text.length) return true;
  if (text.charCodeAt(j) !== 58) return false;
  for (let k = j + 1; k < text.length; k++) if (!isDigit(text.charCodeAt(k))) return false;
  return j + 1 < text.length;
}

// Whether a token joined by `-` or `_` has a part of three or more letters only.
function hasJoinedWord(text: string): boolean {
  if (!text.includes("-") && !text.includes("_")) return false;
  let letters = 0;
  for (let j = 0; j <= text.length; j++) {
    const c = j < text.length ? text.charCodeAt(j) : 45;
    if (c === 45 || c === 95) {
      if (letters >= 3) return true;
      letters = 0;
    } else if (isLetter(c)) {
      if (letters >= 0) letters++;
    } else letters = -1;
  }
  return false;
}

// A token of 8 or more characters, made of letters, digits, `-` and `_`, with both letters and digits:
// a request id, a hash, a token. Words with a digit or two (`utf8`, `v2`, `s3`) are shorter.
function isLongId(text: string): boolean {
  if (text.length < 8) return false;
  let digits = 0;
  let letters = 0;
  for (let j = 0; j < text.length; j++) {
    const c = text.charCodeAt(j);
    if (isDigit(c)) digits++;
    else if (isLetter(c)) letters++;
    else if (c !== 45 && c !== 95) return false;
  }
  return digits >= 2 && letters > 0 && digits + letters >= 8;
}

// A number, optionally signed and with decimals, followed by at most a short unit: 42, -1.5, 3012ms, 45%, 10KB.
function isNumberWithUnit(text: string): boolean {
  let j = 0;
  if (text[0] === "-" || text[0] === "+") j++;
  const firstDigit = j;
  while (j < text.length && (isDigit(text.charCodeAt(j)) || ((text[j] === "." || text[j] === ",") && isDigit(text.charCodeAt(j + 1))))) j++;
  if (j === firstDigit) return false;
  const unit = text.length - j;
  if (unit > 3) return false;
  for (let k = j; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (!(isLetter(c) || c === 37)) return false;
  }
  return true;
}

// A run of digits becomes <n>: `user_12345` is `user_<n>`, `order:7` is `order:<n>`. A single digit right
// after a letter is part of a name and stays: `s3`, `utf8`, `v2`.
function maskDigitRuns(text: string): string {
  let result = "";
  let j = 0;
  let changed = false;
  while (j < text.length) {
    if (isDigit(text.charCodeAt(j))) {
      const from = j;
      while (j < text.length && isDigit(text.charCodeAt(j))) j++;
      if (j - from === 1 && from > 0 && isLetter(text.charCodeAt(from - 1))) {
        result += text[from];
        continue;
      }
      result += "<n>";
      changed = true;
    } else {
      result += text[j];
      j++;
    }
  }
  return changed ? result : text;
}

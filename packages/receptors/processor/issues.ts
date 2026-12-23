import { createHash } from "node:crypto";
import type { Entry } from "@loglane/telemetry/models";
import type { IssueOccurrenceBatch } from "@loglane/durable-workspaces/models/issues";
import { MAX_ISSUES_PER_BATCH, type RecordedIssues } from "@loglane/durable-workspaces/operations/issues";
import { blankInternalEventContext, type InternalEvent } from "@loglane/internal-events";
import { type DurableWorkspaceEnv, getWorkspaceStub } from "@loglane/durable-workspaces/stub";

// Groups error entries into issues. `annotateIssues` runs on the kept entries before they become lake
// rows and sets each error's `_issueId`, the lake's issueId column ($metadata.issueId), so the explorer can
// list an issue's occurrences with a filter on it. `recordIssues` then counts them in the workspace's Durable Object.

export const MAX_FINGERPRINT_FRAMES = 3;
export const MESSAGE_SIGNATURE_CHARS = 120;
const MAX_MESSAGE_CHARS = 1000;
const MAX_STACK_CHARS = 8 * 1024;
const MAX_CULPRIT_CHARS = 300;
const MAX_TYPE_CHARS = 200;
// Frames normalized per error, which bounds the regex work.
const MAX_SCANNED_FRAMES = 50;

export interface IssueOccurrence {
  id: string;
  fingerprint: string;
  service: string | null;
  exceptionType: string;
  message: string;
  culprit: string | null;
  stacktrace: string | null;
  traceId: string | null;
  spanId: string | null;
  timestamp: number;
}

export interface ErrorDetails {
  service: string | null;
  exceptionType: string;
  message: string;
  stacktrace: string | null;
}

// ---------- fingerprint ----------

// A frame line, by shape, one alternative per runtime:
//   V8/JVM `    at getUser (/app/users.ts:42:18)`, Python `  File "/app/main.py", line 42, in get_user`,
//   Ruby `    from /app/user.rb:12:in 'find'`, Firefox/Safari `getUser@https://app/index.js:42:18`,
//   Go/Rust `    /app/main.go:42 +0x1d`.
const FRAME_LINE = /^\s*at |^\s*File "|^\s+from \S+:\d+|^[^\s@{"[]*@\S*:\d+|^\s+\S+\.(go|rs):\d+/;
const PYTHON_FRAME = /^\s*File "/;
// Dependencies, runtimes and vendored code: these vary with library internals and versions, so the
// hash keeps the application's own frames when it has any.
const LIBRARY_FRAME =
  /(^|[\s("@/])(node_modules|site-packages|dist-packages|gems|pkg\/mod|vendor|bower_components)\/|node:|\(internal\/|\(native\)|<anonymous>|\/usr\/local\/go\/src\/|\/rustc\/|\.cargo\/registry\/|^\s*at (java|javax|jdk|sun|kotlin|kotlinx|scala)\.|^\s*at (async )?(new )?Promise[ .]|^\s*at (async )?Generator\.|^\s*at processTicksAndRejections|\bruntime\/|webpack\/bootstrap|webpack\/runtime|^\s*from <internal:|cloudflare:|bun:/;

export function isFrameLine(line: string): boolean {
  return FRAME_LINE.test(line);
}

export function isLibraryFrame(line: string): boolean {
  return LIBRARY_FRAME.test(line);
}

// Strips what changes between deploys and machines but not between bugs: line and column numbers,
// origins, content hashes in bundle names, addresses and long hex ids.
export function normalizeFrame(line: string): string {
  return line
    .replace(/file:\/\//g, "")
    .replace(/https?:\/\/[^/\s)]+/g, "")
    .replace(/(-[A-Za-z0-9_]{8,})+\.(m?js|css)\b/g, ".$2")
    .replace(/\.[0-9a-f]{8,}\.(m?js|css)\b/g, ".$1")
    .replace(/\?[^\s)]*/g, "")
    .replace(/:\d+/g, "")
    .replace(/,? line \d+,?/g, "")
    .replace(/\+?0x[0-9a-fA-F]+/g, "")
    .replace(/\b[0-9a-fA-F]{8,}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// The frames that identify where the error happened, innermost first: Python prints the outermost frame
// first, so its stacks are read from the bottom.
export function stackFrames(stack: string | null | undefined): { all: string[]; inApp: string[] } {
  if (!stack) return { all: [], inApp: [] };
  let lines = stack.split(/\r?\n/).filter(isFrameLine);
  if (lines[0] && PYTHON_FRAME.test(lines[0])) lines = lines.reverse();
  lines = lines.slice(0, MAX_SCANNED_FRAMES);
  const all = lines.map(normalizeFrame).filter(Boolean);
  const inApp = lines
    .filter((line) => !isLibraryFrame(line))
    .map(normalizeFrame)
    .filter(Boolean);
  return { all, inApp };
}

const UUID = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;
const EMAIL = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`)]+/gi;

// The message with everything variable in it redacted, so one bug with different ids, users or values
// stays one issue. A single-quoted run is redacted only when it has no space, so the apostrophe in
// "doesn't" does not pair with a later quote.
export function messageSignature(message: string, exceptionType?: string): string {
  let text = (message.split(/\r?\n/, 1)[0] ?? "").slice(0, MAX_MESSAGE_CHARS);
  if (exceptionType && text.startsWith(`${exceptionType}: `)) text = text.slice(exceptionType.length + 2);
  return text
    .replace(EMAIL, "<email>")
    .replace(URL_PATTERN, "<url>")
    .replace(UUID, "<uuid>")
    .replace(/"[^"]*"/g, '"<str>"')
    .replace(/`[^`]*`/g, "`<str>`")
    .replace(/'[^'\s]+'/g, "'<str>'")
    .replace(/\b0x[0-9a-fA-F]+\b/g, "<hex>")
    .replace(/\b(?=[0-9a-fA-F-]*[0-9])(?=[0-9a-fA-F-]*[a-fA-F])[0-9a-fA-F-]{8,}\b/g, "<hex>")
    .replace(/\d+(\.\d+)?/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MESSAGE_SIGNATURE_CHARS);
}

// The workspace id comes first: the same bug in two workspaces is two issues.
export function fingerprintInputs(workspaceId: string, details: ErrorDetails): string[] {
  const { all, inApp } = stackFrames(details.stacktrace);
  const frames = (inApp.length ? inApp : all).slice(0, MAX_FINGERPRINT_FRAMES);
  return [workspaceId, details.service ?? "", details.exceptionType, ...frames, messageSignature(details.message, details.exceptionType)];
}

export function computeFingerprint(workspaceId: string, details: ErrorDetails): string {
  return createHash("sha1").update(fingerprintInputs(workspaceId, details).join("\n")).digest("hex");
}

// The same output as `deterministicId("issue", fingerprint)` from @loglane/core, computed synchronously
// because it runs on every error in the ingest hot path.
export function issueIdFor(fingerprint: string): string {
  return `iss_${createHash("sha256").update(`issue:${fingerprint}`).digest("hex").slice(0, 24)}`;
}

export function culpritOf(stacktrace: string | null): string | null {
  const { all, inApp } = stackFrames(stacktrace);
  const top = inApp[0] ?? all[0];
  return top ? top.replace(/^at (async )?/, "").slice(0, MAX_CULPRIT_CHARS) : null;
}

// ---------- what counts as an error ----------

const TYPE_KEYS = ["exception.type", "attributes.exception.type", "error.type", "error.name", "err.name", "e.name", "error.kind", "exception.class", "error.class"];
const MESSAGE_KEYS = ["exception.message", "attributes.exception.message", "error.message", "err.message", "e.message"];
const EXCEPTION_STACK_KEYS = ["exception.stacktrace", "attributes.exception.stacktrace", "exception.stack"];
const STACK_KEYS = [...EXCEPTION_STACK_KEYS, "error.stack", "error.stacktrace", "err.stack", "e.stack", "stack", "stacktrace", "stack_trace"];
// `_error` values the pipeline synthesizes when it has no error text of its own: a span marked failed
// with no message, an HTTP status, an error-level log with no message. They say nothing about which
// bug it is, so they do not make issues (a 4xx is usually the caller's mistake anyway).
// Errors that say only that something failed: an issue needs an exception or a message that tells errors apart.
const GENERIC_ERRORS = /^(Span status error|HTTP \d{3}|(error|fatal|critical) log|error|err|failed|failure|fail|exception|internal( server)? error|unknown( error)?)$/i;
const TYPE_PREFIX = /^((?:[A-Za-z_$][\w$]*[.:]{1,2})*[A-Z][\w$]*(?:Error|Exception|Fault|Panic|Failure)|Error|panic):\s/;

function sourceOf(entry: Entry): Record<string, unknown> {
  return entry._source && typeof entry._source === "object" ? entry._source : {};
}

function pick(source: Record<string, unknown>, entry: Entry, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key] ?? entry[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function hasStackFrames(text: string): boolean {
  return text.split(/\r?\n/).some(isFrameLine);
}

// The error an entry reports, or undefined when it is not an issue occurrence. `spansWithExceptions`
// holds the span ids whose exception events are in the same batch: the event is the occurrence, and
// the span (whose `_error` copies the event's message) is not counted twice.
export function errorDetails(entry: Entry, spansWithExceptions: ReadonlySet<string> = new Set()): ErrorDetails | undefined {
  const source = sourceOf(entry);
  const exceptionType = pick(source, entry, TYPE_KEYS);
  const exceptionMessage = pick(source, entry, MESSAGE_KEYS);
  const exceptionStack = pick(source, entry, EXCEPTION_STACK_KEYS);
  const hasException = Boolean(exceptionType || exceptionMessage || exceptionStack);
  const error = typeof entry._error === "string" ? entry._error.trim() : "";
  const meaningfulError = Boolean(error) && !GENERIC_ERRORS.test(error);

  if (entry._type === "span_event") {
    if (!hasException) return undefined;
  } else if (entry._type === "span" && entry._spanId && spansWithExceptions.has(entry._spanId)) {
    return undefined;
  } else if (!hasException && !meaningfulError) {
    return undefined;
  }

  let message = exceptionMessage || (meaningfulError ? error : "") || exceptionType || "";
  let stacktrace = pick(source, entry, STACK_KEYS) ?? null;
  // A stack printed into the message (`Error: boom\n    at ...`) is split off it.
  if (!stacktrace && hasStackFrames(message)) stacktrace = message;
  message = (message.split(/\r?\n/, 1)[0] ?? "").trim();
  const prefixed = TYPE_PREFIX.exec(message) ?? (stacktrace ? TYPE_PREFIX.exec(stacktrace) : null);
  const type = exceptionType || prefixed?.[1] || "Error";
  if (prefixed && message.startsWith(`${prefixed[1]}: `) && message.length > prefixed[0].length) message = message.slice(prefixed[0].length);
  return {
    service: entry._service || null,
    exceptionType: type.slice(0, MAX_TYPE_CHARS),
    message: (message || type).slice(0, MAX_MESSAGE_CHARS),
    stacktrace: stacktrace ? stacktrace.slice(0, MAX_STACK_CHARS) : null,
  };
}

function isExceptionEvent(entry: Entry): boolean {
  if (entry._type !== "span_event" || !entry._spanId) return false;
  const source = sourceOf(entry);
  return Boolean(source["attributes.exception.type"] || source["attributes.exception.message"] || source["attributes.exception.stacktrace"]);
}

export function annotateIssues(workspaceId: string, entries: Entry[]): IssueOccurrence[] {
  const spansWithExceptions = new Set<string>();
  for (const entry of entries) if (isExceptionEvent(entry)) spansWithExceptions.add(entry._spanId as string);
  const occurrences: IssueOccurrence[] = [];
  for (const entry of entries) {
    const details = errorDetails(entry, spansWithExceptions);
    if (!details) continue;
    const fingerprint = computeFingerprint(workspaceId, details);
    const id = issueIdFor(fingerprint);
    entry._issueId = id;
    occurrences.push({
      id,
      fingerprint,
      service: details.service,
      exceptionType: details.exceptionType,
      message: details.message,
      culprit: culpritOf(details.stacktrace),
      stacktrace: details.stacktrace,
      traceId: entry._traceId || null,
      spanId: entry._spanId || null,
      timestamp: entry._timestamp,
    });
  }
  return occurrences;
}

// One row per fingerprint: counts and first/last seen across the batch, the sample from the newest
// occurrence. Capped so one request writes a bounded number of issues.
export function aggregateOccurrences(dataset: string, occurrences: IssueOccurrence[], cap = MAX_ISSUES_PER_BATCH): IssueOccurrenceBatch[] {
  const byFingerprint = new Map<string, IssueOccurrenceBatch>();
  for (const occurrence of occurrences) {
    const current = byFingerprint.get(occurrence.fingerprint);
    if (!current) {
      if (byFingerprint.size >= cap) continue;
      byFingerprint.set(occurrence.fingerprint, {
        id: occurrence.id,
        fingerprint: occurrence.fingerprint,
        dataset,
        service: occurrence.service,
        exceptionType: occurrence.exceptionType,
        message: occurrence.message,
        culprit: occurrence.culprit,
        stacktrace: occurrence.stacktrace,
        traceId: occurrence.traceId,
        spanId: occurrence.spanId,
        firstSeenAt: occurrence.timestamp,
        lastSeenAt: occurrence.timestamp,
        count: 1,
      });
      continue;
    }
    current.count++;
    current.firstSeenAt = Math.min(current.firstSeenAt, occurrence.timestamp);
    if (occurrence.timestamp >= current.lastSeenAt) {
      current.lastSeenAt = occurrence.timestamp;
      current.message = occurrence.message;
      current.culprit = occurrence.culprit ?? current.culprit;
      current.stacktrace = occurrence.stacktrace ?? current.stacktrace;
      current.traceId = occurrence.traceId ?? current.traceId;
      current.spanId = occurrence.spanId ?? current.spanId;
    }
  }
  return [...byFingerprint.values()];
}

export async function recordIssues(env: Partial<DurableWorkspaceEnv>, workspaceId: string, dataset: string, occurrences: IssueOccurrence[]): Promise<RecordedIssues> {
  if (!env.DurableWorkspace || !occurrences.length) return { detected: [], reopened: [] };
  return getWorkspaceStub({ DurableWorkspace: env.DurableWorkspace }, workspaceId).issues.recordIssueOccurrences(aggregateOccurrences(dataset, occurrences));
}

// The issues a batch opened or reopened, as internal events from ingest.
export function issueEvents(workspaceId: string, recorded: RecordedIssues): InternalEvent[] {
  const summary = (batch: IssueOccurrenceBatch) => ({
    id: batch.id,
    fingerprint: batch.fingerprint,
    dataset: batch.dataset,
    service: batch.service,
    exceptionType: batch.exceptionType,
    message: batch.message,
    culprit: batch.culprit,
    firstSeenAt: batch.firstSeenAt,
    lastSeenAt: batch.lastSeenAt,
    count: batch.count,
  });
  const base = { origin: "system:ingest", actor: { type: "system" }, workspaceId, context: blankInternalEventContext() } as const;
  return [
    ...recorded.detected.map(
      (batch): InternalEvent => ({
        ...base,
        type: "issue.detected",
        resource: { type: "issue", id: batch.id },
        data: { issue: summary(batch), dataset: batch.dataset, service: batch.service },
      }),
    ),
    ...recorded.reopened.map(
      (batch): InternalEvent => ({ ...base, type: "issue.reopened", resource: { type: "issue", id: batch.id }, data: { issue: summary(batch), how: "regressed" } }),
    ),
  ];
}

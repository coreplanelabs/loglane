// Human output: tables for lists, key-value blocks for single objects, readable timestamps. JSON mode prints the
// server's response untouched.

export type Style = (text: string) => string;
export interface Styles {
  bold: Style;
  dim: Style;
  cyan: Style;
  red: Style;
  green: Style;
  yellow: Style;
}

export function styles(color: boolean): Styles {
  const wrap = (code: string): Style => (color ? (text) => `\x1B[${code}m${text}\x1B[0m` : (text) => text);
  return { bold: wrap("1"), dim: wrap("2"), cyan: wrap("36"), red: wrap("31"), green: wrap("32"), yellow: wrap("33") };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Local time as `YYYY-MM-DD HH:MM:SS`, or UTC with `utc`. */
export function formatDateTime(ms: number, options: { utc?: boolean; millis?: boolean } = {}): string {
  const d = new Date(ms);
  const [y, mo, da, h, mi, s, ml] = options.utc
    ? [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()]
    : [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()];
  const base = `${y}-${pad2(mo)}-${pad2(da)} ${pad2(h)}:${pad2(mi)}:${pad2(s)}`;
  return options.millis ? `${base}.${String(ml).padStart(3, "0")}` : base;
}

export function formatRelative(ms: number, now: number): string {
  const diff = now - ms;
  const abs = Math.abs(diff);
  const units: Array<[number, string]> = [
    [86_400_000 * 365, "y"],
    [86_400_000 * 30, "mo"],
    [86_400_000, "d"],
    [3_600_000, "h"],
    [60_000, "m"],
    [1000, "s"],
  ];
  if (abs < 1000) return "just now";
  const [size, label] = units.find(([unit]) => abs >= unit) ?? [1000, "s"];
  const amount = Math.floor(abs / size);
  return diff >= 0 ? `${amount}${label} ago` : `in ${amount}${label}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  if (ms < 1) return `${Math.round(ms * 1000)}µs`;
  if (ms < 1000) return `${Math.round(ms * 10) / 10}ms`;
  if (ms < 60_000) return `${Math.round(ms / 100) / 10}s`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
  return `${Math.floor(ms / 3_600_000)}h ${Math.round((ms % 3_600_000) / 60_000)}m`;
}

// Epoch milliseconds between 2001 and 2286: anything named like a time in that range is shown as a date.
const TIME_KEY = /(At|Time|time|timestamp|Timestamp|StartMs|EndMs|^from|^to|^expires)$/;
export function isTimestamp(key: string, value: unknown): value is number {
  return typeof value === "number" && value > 1e12 && value < 1e13 && TIME_KEY.test(key);
}

export function formatNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 1000) / 1000);
}

/** One cell or value, flattened for a table. */
export function cell(value: unknown, key = ""): string {
  if (value === null || value === undefined) return "";
  if (isTimestamp(key, value)) return formatDateTime(value);
  if (typeof value === "number") return formatNumber(value);
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value)) return value.every((item) => typeof item !== "object" || item === null) ? value.join(", ") : `${value.length} items`;
  return JSON.stringify(value);
}

/** Text from the API without control characters, which could move the cursor, recolor the terminal or write its title. */
export function plain(text: string): string {
  return text.replace(/(?![\n\t])\p{Cc}/gu, "\uFFFD");
}

export function truncate(text: string, max: number): string {
  const single = plain(text).replace(/\s+/g, " ").trim();
  return single.length > max ? `${single.slice(0, Math.max(1, max - 1))}…` : single;
}

export interface Column<T> {
  header: string;
  value: (row: T) => unknown;
  /** Field name, used to spot timestamps. */
  key?: string;
  max?: number;
  align?: "right";
  /** Spaces before the value, for a tree. */
  indent?: (row: T) => number;
}

export function renderTable<T>(rows: T[], columns: Array<Column<T>>, s: Styles = styles(false)): string {
  if (rows.length === 0) return "";
  const cells = rows.map((row) =>
    columns.map((column) => " ".repeat(column.indent?.(row) ?? 0) + truncate(cell(column.value(row), column.key ?? column.header), column.max ?? 60)),
  );
  const widths = columns.map((column, i) => Math.max(column.header.length, ...cells.map((line) => (line[i] ?? "").length)));
  const fit = (text: string, i: number) => (columns[i]?.align === "right" ? text.padStart(widths[i] ?? 0) : text.padEnd(widths[i] ?? 0));
  const head = columns.map((column, i) => s.bold(fit(plain(column.header).toUpperCase(), i))).join("  ");
  const body = cells.map((line) =>
    line
      .map((text, i) => fit(text, i))
      .join("  ")
      .trimEnd(),
  );
  return `${[head.trimEnd(), ...body].join("\n")}\n`;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function kvValue(key: string, value: unknown, now: number, depth: number): string[] {
  if (isTimestamp(key, value)) return [`${formatDateTime(value)} (${formatRelative(value, now)})`];
  if (isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return ["{}"];
    if (depth >= 3) return [JSON.stringify(value)];
    return renderKeyValueLines(value, now, depth + 1);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return ["[]"];
    if (value.every((item) => !isRecord(item) && !Array.isArray(item))) return [value.map((item) => cell(item)).join(", ")];
    if (depth >= 3) return [JSON.stringify(value)];
    return value.flatMap((item) => {
      const lines = isRecord(item) ? renderKeyValueLines(item, now, depth + 1) : [cell(item)];
      return lines.map((line, j) => `${j === 0 ? "- " : "  "}${line}`);
    });
  }
  if (typeof value === "string" && value.includes("\n")) return value.split("\n");
  return [cell(value, key)];
}

function renderKeyValueLines(record: Record<string, unknown>, now: number, depth = 0): string[] {
  const entries = Object.entries(record).filter(([, value]) => value !== undefined);
  const width = Math.max(0, ...entries.map(([key]) => key.length));
  const lines: string[] = [];
  for (const [key, value] of entries) {
    const rendered = kvValue(key, value, now, depth);
    const block = isRecord(value) || (Array.isArray(value) && rendered.length > 1) || rendered.length > 1;
    if (block && rendered.length > 0 && !(rendered.length === 1 && (rendered[0] === "{}" || rendered[0] === "[]"))) {
      lines.push(`${key}:`);
      for (const line of rendered) lines.push(`  ${line}`);
    } else lines.push(`${key.padEnd(width)}  ${rendered[0] ?? ""}`);
  }
  return lines;
}

export function renderKeyValue(record: Record<string, unknown>, now: number): string {
  return `${plain(renderKeyValueLines(record, now).join("\n"))}\n`;
}

/** Picks fields, in order, from an object. Fields may be renamed with `[from, label]`. */
export function pick(record: Record<string, unknown>, fields: Array<string | [string, string]>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const [from, to] = Array.isArray(field) ? field : [field, field];
    if (from in record) out[to] = record[from];
  }
  return out;
}

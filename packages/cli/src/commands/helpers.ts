import * as p from "@clack/prompts";
import { type Args, bool, list, num, str } from "../args";
import type { ApiClient } from "../client";
import type { OptionDef } from "../command";
import type { Context } from "../context";
import { CLIError, ExitCode } from "../errors";
import { type Column, formatDateTime, formatDuration, formatNumber, plain, renderTable, truncate } from "../output";
import type { QueryFlags } from "../query";

export const TIME_OPTIONS: OptionDef[] = [
  { flag: "--last <duration>", description: "Window ending now, e.g. 15m, 1h, 7d (default 1h)" },
  { flag: "--from <time>", description: "Window start: ISO date, epoch ms, or a duration ago (2h)" },
  { flag: "--to <time>", description: "Window end (default now)" },
];

export const FILTER_OPTIONS: OptionDef[] = [
  { flag: "--dataset <slug>", description: "Dataset to read (repeatable; default all)", type: "array" },
  { flag: "--filter <expr>", description: 'Filter "key op value" (repeatable), e.g. "$metadata.statusCode >= 500"', type: "array" },
  { flag: "--or", description: "Match any filter instead of all", type: "boolean" },
  { flag: "--service <name>", description: "Shorthand for --filter '$metadata.service = <name>'" },
  { flag: "--level <level>", description: "Shorthand for a $metadata.level filter (comma-separated for several)" },
];

export const CALC_OPTIONS: OptionDef[] = [
  { flag: "--calc <expr>", description: "Calculation (repeatable): count, p90($metadata.duration), uniq(user.id) as users", type: "array" },
  { flag: "--group-by <key>", description: "Group by a field (repeatable); add :number or :boolean for other types", type: "array" },
  { flag: "--order-by <alias[:asc]>", description: "Order groups by a calculation (default the first, descending)" },
  { flag: "--bucket <duration>", description: "Series bucket width, e.g. 1m, 5m, 1h" },
];

export const SEARCH_OPTIONS: OptionDef[] = [
  { flag: "--search <text>", description: "Full-text search over message, error and attributes" },
  { flag: "--regex", description: "Treat --search as a regular expression", type: "boolean" },
  { flag: "--match-case", description: "Make --search case-sensitive", type: "boolean" },
];

export const QUERY_OPTIONS: OptionDef[] = [...FILTER_OPTIONS, ...SEARCH_OPTIONS, ...CALC_OPTIONS, ...TIME_OPTIONS];

export const YES_OPTION: OptionDef = { flag: "--yes", description: "Skip the confirmation prompt", type: "boolean", short: "-y" };

export function queryFlags(args: Args): QueryFlags {
  return {
    view: str(args, "view"),
    datasets: list(args, "dataset"),
    filters: list(args, "filter"),
    or: bool(args, "or"),
    calcs: list(args, "calc"),
    groupBys: list(args, "groupBy"),
    orderBy: str(args, "orderBy"),
    search: str(args, "search"),
    regex: bool(args, "regex"),
    matchCase: bool(args, "matchCase"),
    service: str(args, "service"),
    level: str(args, "level"),
    limit: num(args, "limit"),
    bucket: str(args, "bucket"),
    last: str(args, "last"),
    from: str(args, "from"),
    to: str(args, "to"),
  };
}

export function timeFlags(args: Args): { last?: string; from?: string; to?: string } {
  return { last: str(args, "last"), from: str(args, "from"), to: str(args, "to") };
}

export function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CLIError(`${what} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, ExitCode.USAGE);
  }
}

/** JSON from a file path, or from stdin for "-". */
export async function readJsonSource(ctx: Context, source: string): Promise<unknown> {
  if (source === "-") return parseJson(await ctx.deps.readStdin(), "stdin");
  let text: string;
  try {
    text = ctx.deps.readFile(source);
  } catch {
    throw new CLIError(`Could not read ${source}`, ExitCode.USAGE);
  }
  return parseJson(text, source);
}

export async function readJsonObject(ctx: Context, source: string): Promise<Record<string, unknown>> {
  const value = await readJsonSource(ctx, source);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new CLIError(`${source === "-" ? "stdin" : source} must hold a JSON object`, ExitCode.USAGE);
  return value as Record<string, unknown>;
}

/** Drops undefined fields, so a PATCH only names what changed. */
export function defined<T extends Record<string, unknown>>(record: T): Partial<T> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as Partial<T>;
}

/** Reads the current version and sends the change with it: the API refuses a stale write with a 409. */
export async function patchVersioned<T>(client: ApiClient, path: string, patch: Record<string, unknown>, current?: { version?: unknown }): Promise<T> {
  const base = current ?? (await client.get<{ version?: unknown }>(path));
  if (Object.keys(patch).length === 0) throw new CLIError("Nothing to change", ExitCode.USAGE, "Pass at least one flag to change, or --file");
  return client.patch<T>(path, { ...patch, version: base.version });
}

export async function confirm(ctx: Context, args: Args, message: string): Promise<void> {
  if (bool(args, "yes") || !ctx.interactive) return;
  const answer = await p.confirm({ message, initialValue: false });
  if (p.isCancel(answer) || !answer) throw new CLIError("Cancelled", ExitCode.GENERAL);
}

export function webUrl(ctx: Context, path: string): string {
  return `${ctx.requireUrl()}${path}`;
}

// ---------- query results ----------

type Aggregate = { value: number; count: number; groups: Array<{ key: string; value: unknown }> };
type Event = { $metadata: Record<string, unknown>; dataset: string; timestamp: number; source: Record<string, unknown> };
export interface QueryResult {
  run?: { view?: string; timeframe?: { from: number; to: number }; sql?: string[] };
  statistics?: { elapsed?: number; rows_read?: number; engine?: string };
  events?: { events: Event[]; count: number; hasMore: boolean };
  calculations?: Array<{ alias: string; calculation: string; aggregates: Aggregate[] }>;
  traces?: Array<Record<string, unknown>>;
  invocations?: Record<string, Event[]>;
  patterns?: Array<{ pattern: string; service: string; count: number }>;
}

export const EVENT_COLUMNS: Array<Column<Event>> = [
  { header: "Time", value: (e) => formatDateTime(e.timestamp, { millis: true }) },
  { header: "Dataset", value: (e) => e.dataset, max: 20 },
  { header: "Service", value: (e) => e.$metadata.service, max: 24 },
  { header: "Level", value: (e) => e.$metadata.level ?? e.$metadata.type, max: 8 },
  { header: "Message", value: (e) => e.$metadata.message ?? e.$metadata.error ?? e.$metadata.spanName ?? "", max: 100 },
];

export function renderQueryResult(ctx: Context, result: QueryResult): string {
  const parts: string[] = [];
  if (result.run?.sql?.length) parts.push(result.run.sql.join("\n\n"));
  if (result.calculations) {
    for (const calc of result.calculations) {
      const groupKeys = [...new Set(calc.aggregates.flatMap((a) => a.groups.map((g) => g.key)))];
      const columns: Array<Column<Aggregate>> = [
        ...groupKeys.map((key) => ({ header: key, value: (a: Aggregate) => a.groups.find((g) => g.key === key)?.value, max: 60 })),
        { header: calc.alias, value: (a: Aggregate) => formatNumber(a.value), align: "right" as const },
        { header: "Count", value: (a: Aggregate) => a.count, align: "right" as const },
      ];
      parts.push(calc.aggregates.length ? renderTable(calc.aggregates, columns, ctx.s) : `${plain(calc.alias)}: no data`);
    }
  }
  if (result.events && !result.calculations) {
    parts.push(result.events.events.length ? renderTable(result.events.events, EVENT_COLUMNS, ctx.s) : "No events match.");
  }
  if (result.traces) {
    const columns: Array<Column<Record<string, unknown>>> = [
      { header: "Start", value: (t) => formatDateTime(Number(t.traceStartMs)) },
      { header: "Trace", value: (t) => t.traceId },
      { header: "Root", value: (t) => t.rootSpanName || t.rootTransactionName, max: 40 },
      { header: "Services", value: (t) => t.service, max: 30 },
      { header: "Spans", value: (t) => t.spans, align: "right" },
      { header: "Errors", value: (t) => (Array.isArray(t.errors) ? t.errors.length : 0), align: "right" },
      { header: "Duration", value: (t) => formatDuration(Number(t.traceDurationMs)), align: "right" },
    ];
    parts.push(result.traces.length ? renderTable(result.traces, columns, ctx.s) : "No traces match.");
  }
  if (result.invocations) {
    const entries = Object.entries(result.invocations);
    if (!entries.length) parts.push("No invocations match.");
    for (const [requestId, events] of entries) parts.push(`${ctx.s.bold(plain(requestId))}\n${renderTable(events, EVENT_COLUMNS, ctx.s)}`);
  }
  if (result.patterns) {
    const columns: Array<Column<{ pattern: string; service: string; count: number }>> = [
      { header: "Count", value: (row) => row.count, align: "right" },
      { header: "Service", value: (row) => row.service, max: 24 },
      { header: "Pattern", value: (row) => row.pattern, max: 120 },
    ];
    parts.push(result.patterns.length ? renderTable(result.patterns, columns, ctx.s) : "No patterns.");
  }
  return parts.join("\n").replace(/\n+$/, "");
}

export function statsLine(result: QueryResult): string | null {
  const bits: string[] = [];
  if (result.events && !result.calculations) bits.push(`${result.events.count} events${result.events.hasMore ? " (more available; raise --limit or narrow the window)" : ""}`);
  if (result.traces) bits.push(`${result.traces.length} traces`);
  if (result.statistics?.elapsed !== undefined) bits.push(formatDuration(result.statistics.elapsed));
  if (result.statistics?.engine) bits.push(result.statistics.engine);
  return bits.length ? bits.join(" · ") : null;
}

export function printQueryResult(ctx: Context, result: QueryResult): void {
  if (ctx.json) {
    ctx.printJson(result);
    return;
  }
  ctx.out(renderQueryResult(ctx, result));
  const stats = statsLine(result);
  if (stats) ctx.note(ctx.s.dim(stats));
}

export { truncate };

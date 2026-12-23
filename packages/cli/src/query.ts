import { buildQueryRequest, type Calculation, type ExplorerQuery, type Filter, type GroupBy, requestFilters, sanitizeExplorerQuery } from "../../telemetry/explorer";
import { CLIError, ExitCode } from "./errors";
import { parseDuration, rangeFromFlags, type TimeRange } from "./time";

// Turns flags into the explorer's query model, the same shape the web app saves, then into an API request with the
// explorer's own builder, so a CLI query and a UI query read the same rows.

export type ValueType = "string" | "number" | "boolean";
export type QueryView = "events" | "calculations" | "traces" | "invocations" | "patterns";

const VALUE_TYPES: ValueType[] = ["string", "number", "boolean"];
const VIEWS: QueryView[] = ["events", "calculations", "traces", "invocations", "patterns"];
const NUMERIC_METADATA = new Set(["$metadata.statusCode", "$metadata.duration", "$metadata.traceDuration", "$metadata.startTime", "$metadata.endTime"]);

const OPERATORS: Record<string, Filter["operation"]> = {
  "=": "eq",
  "==": "eq",
  eq: "eq",
  "!=": "neq",
  neq: "neq",
  ">": "gt",
  gt: "gt",
  ">=": "gte",
  gte: "gte",
  "<": "lt",
  lt: "lt",
  "<=": "lte",
  lte: "lte",
  "~": "includes",
  contains: "includes",
  includes: "includes",
  "!~": "not_includes",
  not_contains: "not_includes",
  not_includes: "not_includes",
  starts_with: "starts_with",
  ends_with: "ends_with",
  regex: "regex",
  in: "in",
  not_in: "not_in",
  exists: "exists",
  is_null: "is_null",
};
const VALUELESS = new Set<Filter["operation"]>(["exists", "is_null"]);
const NUMERIC_OPS = new Set<Filter["operation"]>(["gt", "gte", "lt", "lte"]);

const CALC_OPERATORS = [
  "count",
  "uniq",
  "sum",
  "avg",
  "min",
  "max",
  "median",
  "p001",
  "p01",
  "p05",
  "p10",
  "p25",
  "p75",
  "p90",
  "p95",
  "p99",
  "p999",
  "stddev",
  "variance",
] as const;

/** `key:type` → key and an explicit type. */
function splitType(raw: string): { key: string; type?: ValueType } {
  const match = raw.match(/^(.+):(string|number|boolean)$/);
  return match ? { key: match[1] as string, type: match[2] as ValueType } : { key: raw };
}

/**
 * `key op value`, e.g. `$metadata.service = api`, `$metadata.statusCode >= 500`, `level in error,warn`,
 * `message ~ timeout`, `user.id exists`. Add `:type` to the key to force a type.
 */
export function parseFilter(input: string): Filter {
  const text = input.trim();
  const symbolic = text.match(/^(\S+?)\s*(==|!=|>=|<=|!~|=|>|<|~)\s*(.*)$/);
  const worded = text.match(/^(\S+)\s+([a-z_]+)(?:\s+(.*))?$/i);
  let rawKey: string;
  let opText: string;
  let value: string | undefined;
  if (symbolic && !/^[a-z_]+$/i.test(symbolic[2] as string)) {
    [, rawKey, opText, value] = symbolic as unknown as [string, string, string, string];
  } else if (worded && OPERATORS[(worded[2] as string).toLowerCase()]) {
    rawKey = worded[1] as string;
    opText = (worded[2] as string).toLowerCase();
    value = worded[3];
  } else {
    throw new CLIError(`Invalid filter: "${input}"`, ExitCode.USAGE, 'Write filters as "key op value", e.g. "$metadata.statusCode >= 500" or "$metadata.service = api"');
  }
  const operation = OPERATORS[opText] as Filter["operation"];
  const { key, type: explicit } = splitType(rawKey);
  value = value?.trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!VALUELESS.has(operation) && (value === undefined || value === "")) throw new CLIError(`Filter "${input}" needs a value`, ExitCode.USAGE);
  let type: ValueType = explicit ?? "string";
  if (!explicit) {
    if (NUMERIC_OPS.has(operation) || (NUMERIC_METADATA.has(key) && value !== undefined && Number.isFinite(Number(value)))) type = "number";
    else if ((operation === "eq" || operation === "neq") && (value === "true" || value === "false")) type = "boolean";
  }
  const compares = NUMERIC_OPS.has(operation) || operation === "eq" || operation === "neq";
  if (type === "number" && compares && !Number.isFinite(Number(value))) {
    throw new CLIError(`Filter "${input}" compares with a number, and "${value}" is not one`, ExitCode.USAGE, 'Write the number alone, e.g. "$metadata.duration > 500"');
  }
  return VALUELESS.has(operation) ? { key, type, operation } : { key, type, operation, value };
}

/** `count`, `p90($metadata.duration)`, `uniq(user.id)`, `avg(bytes) as avg_bytes`. */
export function parseCalculation(input: string): Calculation {
  const match = input.trim().match(/^([a-z0-9]+)\s*(?:\(\s*([^)]*?)\s*\))?(?:\s+as\s+(\S+))?$/i);
  const operator = match?.[1]?.toLowerCase();
  if (!match || !operator || !(CALC_OPERATORS as readonly string[]).includes(operator)) {
    throw new CLIError(`Invalid calculation: "${input}"`, ExitCode.USAGE, `Use operator(key), e.g. count or p90($metadata.duration). Operators: ${CALC_OPERATORS.join(", ")}`);
  }
  const calculation: Calculation = { operator: operator as Calculation["operator"] };
  if (match[2]) {
    const { key, type } = splitType(match[2]);
    calculation.key = key;
    calculation.keyType = type ?? (operator === "uniq" ? "string" : "number");
  } else if (operator !== "count") {
    throw new CLIError(`${operator} needs a field, e.g. ${operator}($metadata.duration)`, ExitCode.USAGE);
  }
  if (match[3]) calculation.alias = match[3];
  return calculation;
}

export function parseGroupBy(input: string): GroupBy {
  const { key, type } = splitType(input.trim());
  if (!key) throw new CLIError(`Invalid group-by: "${input}"`, ExitCode.USAGE);
  return { value: key, type: type ?? "string" };
}

export interface QueryFlags {
  view?: string;
  datasets?: string[];
  filters?: string[];
  or?: boolean;
  calcs?: string[];
  groupBys?: string[];
  orderBy?: string;
  search?: string;
  regex?: boolean;
  matchCase?: boolean;
  service?: string;
  level?: string;
  traceId?: string;
  limit?: number;
  bucket?: string;
  last?: string;
  from?: string;
  to?: string;
}

export function hasQueryFlags(flags: QueryFlags): boolean {
  return Boolean(flags.datasets?.length || flags.filters?.length || flags.calcs?.length || flags.groupBys?.length || flags.search || flags.service || flags.level || flags.orderBy);
}

/** The explorer query the flags describe. Patterns are not an explorer view, so they come back as events. */
export function explorerQueryFromFlags(flags: QueryFlags, now: number, defaults: { view?: QueryView; rangeMs?: number } = {}): { query: ExplorerQuery; view: QueryView } {
  const calculations = (flags.calcs ?? []).map(parseCalculation);
  const view = (flags.view ?? defaults.view ?? (calculations.length ? "calculations" : "events")) as QueryView;
  if (!VIEWS.includes(view)) throw new CLIError(`Invalid --view: "${view}"`, ExitCode.USAGE, `Use one of: ${VIEWS.join(", ")}`);
  const filters = (flags.filters ?? []).map(parseFilter);
  if (flags.service) filters.push({ key: "$metadata.service", type: "string", operation: "eq", value: flags.service });
  if (flags.level) filters.push({ key: "$metadata.level", type: "string", operation: flags.level.includes(",") ? "in" : "eq", value: flags.level });
  if (flags.traceId) filters.push({ key: "$metadata.traceId", type: "string", operation: "eq", value: flags.traceId });
  const range: TimeRange = rangeFromFlags(flags, now, defaults.rangeMs);
  const query: ExplorerQuery = {
    view: view === "patterns" ? "events" : view,
    range,
    datasets: flags.datasets ?? [],
    calculations: view === "calculations" ? (calculations.length ? calculations : [{ operator: "count" }]) : calculations,
    filters,
    filterCombination: flags.or ? "or" : "and",
    groupBys: (flags.groupBys ?? []).map(parseGroupBy),
  };
  if (flags.search) query.needle = { value: flags.search, ...(flags.regex ? { isRegex: true } : {}), ...(flags.matchCase ? { matchCase: true } : {}) };
  if (flags.orderBy) {
    const [value, order] = flags.orderBy.split(":");
    query.orderBy = { value: value as string, order: order === "asc" ? "asc" : "desc" };
  } else if (calculations[0] && query.groupBys.length) {
    query.orderBy = { value: calculations[0].alias || calculationLabel(calculations[0]), order: "desc" };
  }
  if (view === "calculations" && flags.limit) query.limit = Math.min(flags.limit, 100);
  if (flags.bucket) query.bucketMs = parseDuration(flags.bucket, "--bucket");
  return { query, view };
}

function calculationLabel(calculation: Calculation): string {
  return calculation.key ? `${calculation.operator}(${calculation.key})` : calculation.operator;
}

export type QueryRequest = ReturnType<typeof buildQueryRequest>;

/** The API request for an explorer query, with the row limit and time window the flags ask for. */
export function requestFromExplorer(query: ExplorerQuery, now: number, options: { view?: QueryView; limit?: number; dry?: boolean } = {}): QueryRequest {
  const request = buildQueryRequest(query, { now, dry: options.dry });
  if (options.view === "patterns") request.view = "patterns";
  if (options.limit && (request.view === "events" || request.view === "traces" || request.view === "invocations")) request.limit = Math.min(options.limit, 2000);
  return request;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A JSON query from a file: a raw API request (it has `timeframe`) goes out as-is, apart from a time range from the
 * flags; anything else is read as an explorer query, like the ones saved in the library.
 */
export function requestFromJson(input: unknown, flags: QueryFlags, now: number, options: { limit?: number; dry?: boolean } = {}): QueryRequest {
  if (!isRecord(input)) throw new CLIError("The query file must hold a JSON object", ExitCode.USAGE);
  const timeOverride = flags.last || flags.from || flags.to;
  if (isRecord(input.timeframe)) {
    const request = { ...input } as unknown as QueryRequest;
    if (timeOverride) {
      const range = rangeFromFlags(flags, now);
      request.timeframe = range.kind === "absolute" ? { from: range.from, to: range.to } : { from: now - range.ms, to: now };
    }
    if (options.limit) request.limit = options.limit;
    if (options.dry) request.dry = true;
    return request;
  }
  const view = (typeof input.view === "string" ? input.view : undefined) as QueryView | undefined;
  const query = sanitizeExplorerQuery(input);
  if (timeOverride || !isRecord(input.range)) query.range = rangeFromFlags(flags, now);
  return requestFromExplorer(query, now, { view, limit: options.limit, dry: options.dry });
}

export function isValueType(value: string): value is ValueType {
  return (VALUE_TYPES as string[]).includes(value);
}

export { requestFilters as apiFilters, sanitizeExplorerQuery };

import { detailBucketGrainMs } from "@loglane/core/bucketing";
import type { KeysRequest, QueryRequest, ValuesRequest } from "../query";

// The explorer's query model, shared by the web app (URL state, builder), the api (saved queries are
// stored and validated in this shape) and MCP (which runs saved queries on the server).

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const utcDay = (ms: number) => `${MONTHS[new Date(ms).getUTCMonth()]} ${new Date(ms).getUTCDate()}`;
const utcTime = (ms: number) => new Date(ms).toISOString().slice(11, 19);

export type TelemetryQueryRequest = QueryRequest;
export type TelemetryKeysRequest = KeysRequest;
export type TelemetryValuesRequest = ValuesRequest;

export const EXPLORER_VIEWS = ["calculations", "invocations", "traces", "patterns", "events"] as const;
export type ExplorerView = (typeof EXPLORER_VIEWS)[number];

export const VALUE_TYPES = ["string", "number", "boolean"] as const;
export type ValueType = (typeof VALUE_TYPES)[number];

export const CALCULATION_OPERATORS = [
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
  "heatmap",
] as const;
export type CalculationOperator = (typeof CALCULATION_OPERATORS)[number];

export const FILTER_OPERATIONS = [
  "eq",
  "neq",
  "includes",
  "not_includes",
  "starts_with",
  "ends_with",
  "regex",
  "in",
  "not_in",
  "gt",
  "gte",
  "lt",
  "lte",
  "exists",
  "is_null",
] as const;
export type FilterOperation = (typeof FILTER_OPERATIONS)[number];

const VALUELESS_OPERATIONS = new Set<FilterOperation>(["exists", "is_null"]);
const COMPARISONS = new Set<FilterOperation>(["eq", "neq", "gt", "gte", "lt", "lte"]);

export type Calculation = { operator: CalculationOperator; key?: string; keyType?: ValueType; alias?: string };
export type Filter = { key: string; type: ValueType; operation: FilterOperation; value?: string };
export type GroupBy = { type: ValueType; value: string };
export type Needle = { value: string; isRegex?: boolean; matchCase?: boolean };
export type OrderBy = { value: string; order: "asc" | "desc" };

export type TimeRange = { kind: "relative"; ms: number } | { kind: "absolute"; from: number; to: number };

export interface ExplorerQuery {
  view: ExplorerView;
  range: TimeRange;
  // The width of one chart bucket; absent lets the API pick one for the window.
  bucketMs?: number;
  datasets: string[];
  calculations: Calculation[];
  filters: Filter[];
  filterCombination: "and" | "or";
  needle?: Needle;
  groupBys: GroupBy[];
  orderBy?: OrderBy;
  limit?: number;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// The API refuses a window longer than 90 days (settings.maxQueryDays).
export const MAX_QUERY_DAYS = 90;
export const MAX_RANGE_MS = MAX_QUERY_DAYS * DAY;
export const MAX_GRANULARITY = 500;
export const MAX_GROUP_LIMIT = 100;
export const EVENTS_PAGE_SIZE = 100;

export const RELATIVE_PRESETS = [
  // Ranges up to 90 days.
  { label: "1 min", short: "1m", ms: MINUTE },
  { label: "5 mins", short: "5m", ms: 5 * MINUTE },
  { label: "15 mins", short: "15m", ms: 15 * MINUTE },
  { label: "30 mins", short: "30m", ms: 30 * MINUTE },
  { label: "1 hour", short: "1h", ms: HOUR },
  { label: "3 hours", short: "3h", ms: 3 * HOUR },
  { label: "6 hours", short: "6h", ms: 6 * HOUR },
  { label: "12 hours", short: "12h", ms: 12 * HOUR },
  { label: "1 day", short: "1d", ms: DAY },
  { label: "3 days", short: "3d", ms: 3 * DAY },
  { label: "7 days", short: "7d", ms: 7 * DAY },
  { label: "10 days", short: "10d", ms: 10 * DAY },
  { label: "14 days", short: "14d", ms: 14 * DAY },
  { label: "21 days", short: "21d", ms: 21 * DAY },
  { label: "30 days", short: "30d", ms: 30 * DAY },
  { label: "45 days", short: "45d", ms: 45 * DAY },
  { label: "60 days", short: "60d", ms: 60 * DAY },
  { label: "90 days", short: "90d", ms: 90 * DAY },
] as const;

export const GRANULARITY_OPTIONS = [
  { label: "10 secs", ms: 10 * SECOND },
  { label: "30 secs", ms: 30 * SECOND },
  { label: "1 min", ms: MINUTE },
  { label: "5 mins", ms: 5 * MINUTE },
  { label: "15 mins", ms: 15 * MINUTE },
  { label: "30 mins", ms: 30 * MINUTE },
  { label: "1 hr", ms: HOUR },
  { label: "6 hrs", ms: 6 * HOUR },
  { label: "1 day", ms: DAY },
] as const;

export const DEFAULT_RANGE: TimeRange = { kind: "relative", ms: HOUR };

export function defaultExplorerQuery(): ExplorerQuery {
  return {
    view: "calculations",
    range: DEFAULT_RANGE,
    datasets: [],
    calculations: [{ operator: "count" }],
    filters: [],
    filterCombination: "and",
    groupBys: [],
  };
}

export function operationTakesValue(operation: FilterOperation): boolean {
  return !VALUELESS_OPERATIONS.has(operation);
}

export function operatorTakesKey(operator: CalculationOperator): boolean {
  return operator !== "count";
}

export function calculationLabel(calculation: Calculation): string {
  return calculation.key ? `${calculation.operator}(${calculation.key})` : calculation.operator;
}

// The name the API gives a calculation's result, and the one an order or a having refers to it by.
export function calculationAlias(calculation: Calculation): string {
  return calculation.alias || calculationLabel(calculation);
}

export function resolveTimeframe(range: TimeRange, now: number): { from: number; to: number } {
  if (range.kind === "absolute") return { from: range.from, to: range.to };
  return { from: now - range.ms, to: now };
}

// The API takes the width itself, because a bucket count cannot keep a clock-friendly width over a custom range.
export function bucketWidthFor(spanMs: number, bucketMs: number | undefined): number {
  return bucketMs && bucketMs > 0 ? bucketMs : detailBucketGrainMs(spanMs);
}

export function bucketWidthLabel(ms: number): string {
  const units = [
    { ms: DAY, one: "day", many: "days" },
    { ms: HOUR, one: "hr", many: "hrs" },
    { ms: MINUTE, one: "min", many: "mins" },
    { ms: SECOND, one: "sec", many: "secs" },
  ];
  const unit = units.find((candidate) => ms % candidate.ms === 0) ?? { ms: SECOND, one: "sec", many: "secs" };
  const count = ms / unit.ms;
  return `${count} ${count === 1 ? unit.one : unit.many}`;
}

// A bucket wider than half the window draws one point, and one narrower than the API's cap is cut to the cap.
export function granularityOptionsFor(spanMs: number) {
  return GRANULARITY_OPTIONS.filter((option) => spanMs / option.ms >= 2 && spanMs / option.ms <= MAX_GRANULARITY);
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T => typeof value === "string" && (values as readonly string[]).includes(value);
const nonEmptyString = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function sanitizeRange(value: unknown): TimeRange {
  if (!isRecord(value)) return DEFAULT_RANGE;
  if (value.kind === "relative" && finite(value.ms) && value.ms > 0) return { kind: "relative", ms: Math.min(value.ms, MAX_RANGE_MS) };
  if (value.kind === "absolute" && finite(value.from) && finite(value.to) && value.from < value.to) {
    return { kind: "absolute", from: value.from, to: Math.min(value.to, value.from + MAX_RANGE_MS) };
  }
  return DEFAULT_RANGE;
}

function sanitizeCalculation(value: unknown): Calculation | null {
  if (!isRecord(value) || !isOneOf(CALCULATION_OPERATORS, value.operator)) return null;
  const calculation: Calculation = { operator: value.operator };
  if (nonEmptyString(value.key)) calculation.key = value.key;
  if (isOneOf(VALUE_TYPES, value.keyType)) calculation.keyType = value.keyType;
  if (nonEmptyString(value.alias)) calculation.alias = value.alias;
  return calculation;
}

function sanitizeFilter(value: unknown): Filter | null {
  if (!isRecord(value) || typeof value.key !== "string" || !isOneOf(FILTER_OPERATIONS, value.operation)) return null;
  const filter: Filter = { key: value.key, type: isOneOf(VALUE_TYPES, value.type) ? value.type : "string", operation: value.operation };
  if (typeof value.value === "string" || typeof value.value === "number" || typeof value.value === "boolean") filter.value = String(value.value);
  return filter;
}

function sanitizeGroupBy(value: unknown): GroupBy | null {
  if (!isRecord(value) || !nonEmptyString(value.value)) return null;
  return { value: value.value, type: isOneOf(VALUE_TYPES, value.type) ? value.type : "string" };
}

function sanitizeList<T>(value: unknown, item: (value: unknown) => T | null, max: number): T[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(item)
    .filter((entry): entry is T => entry !== null)
    .slice(0, max);
}

// The URL is typed by people and pasted from chats, so every field is read defensively and anything
// unreadable falls back to the default query rather than failing the page.
export function sanitizeExplorerQuery(value: unknown): ExplorerQuery {
  const defaults = defaultExplorerQuery();
  if (!isRecord(value)) return defaults;
  const query: ExplorerQuery = {
    view: isOneOf(EXPLORER_VIEWS, value.view) ? value.view : defaults.view,
    range: sanitizeRange(value.range),
    datasets: sanitizeList(value.datasets, (entry) => (nonEmptyString(entry) ? entry : null), 50),
    calculations: Array.isArray(value.calculations) ? sanitizeList(value.calculations, sanitizeCalculation, 10) : defaults.calculations,
    filters: sanitizeList(value.filters, sanitizeFilter, 50),
    filterCombination: value.filterCombination === "or" ? "or" : "and",
    groupBys: sanitizeList(value.groupBys, sanitizeGroupBy, 5),
  };
  if (finite(value.bucketMs) && value.bucketMs > 0) query.bucketMs = value.bucketMs;
  if (isRecord(value.needle) && nonEmptyString(value.needle.value)) {
    query.needle = { value: value.needle.value };
    if (value.needle.isRegex === true) query.needle.isRegex = true;
    if (value.needle.matchCase === true) query.needle.matchCase = true;
  }
  if (isRecord(value.orderBy) && nonEmptyString(value.orderBy.value)) {
    query.orderBy = { value: value.orderBy.value, order: value.orderBy.order === "asc" ? "asc" : "desc" };
  }
  if (finite(value.limit) && value.limit >= 1) query.limit = Math.min(Math.round(value.limit), MAX_GROUP_LIMIT);
  return query;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(encoded: string): string {
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

export function encodeExplorerQuery(query: ExplorerQuery): string {
  return toBase64Url(JSON.stringify(query));
}

export function decodeExplorerQuery(encoded: unknown): ExplorerQuery {
  if (typeof encoded !== "string" || encoded === "") return defaultExplorerQuery();
  try {
    return sanitizeExplorerQuery(JSON.parse(fromBase64Url(encoded)));
  } catch {
    return defaultExplorerQuery();
  }
}

export function isCompleteCalculation(calculation: Calculation): boolean {
  return !operatorTakesKey(calculation.operator) || !!calculation.key;
}

// Only calculation queries draw as charts, numbers and tables (and only they can drive an alert).
export function canShowOnDashboard(query: ExplorerQuery): boolean {
  return query.view === "calculations" && query.calculations.length > 0 && query.calculations.every(isCompleteCalculation);
}

// What a dashboard widget can hold: a complete calculation query, drawn as a chart, or any other view
// (requests, traces, patterns, raw data), drawn as a list of its latest rows.
export function canPinToDashboard(query: ExplorerQuery): boolean {
  return query.view === "calculations" ? canShowOnDashboard(query) : true;
}

// Two queries are the same when they open the same explorer page. Both sides go through the sanitiser,
// which builds every field in a fixed order, so their JSON compares.
export function sameExplorerQuery(a: unknown, b: unknown): boolean {
  return JSON.stringify(sanitizeExplorerQuery(a)) === JSON.stringify(sanitizeExplorerQuery(b));
}

export type RequestFilter = NonNullable<NonNullable<TelemetryQueryRequest["parameters"]>["filters"]>[number];

export function filterValue(filter: Filter): string | number | boolean | undefined {
  if (!operationTakesValue(filter.operation)) return undefined;
  const raw = filter.value?.trim() ?? "";
  if (raw === "") return undefined;
  if (filter.type === "number" && COMPARISONS.has(filter.operation)) {
    const number = Number(raw);
    return Number.isFinite(number) ? number : undefined;
  }
  if (filter.type === "boolean" && (filter.operation === "eq" || filter.operation === "neq")) {
    if (raw === "true" || raw === "false") return raw === "true";
    return undefined;
  }
  return raw;
}

export function isCompleteFilter(filter: Filter): boolean {
  if (!filter.key) return false;
  return !operationTakesValue(filter.operation) || filterValue(filter) !== undefined;
}

export function requestFilters(filters: Filter[]): RequestFilter[] {
  return filters.filter(isCompleteFilter).map((filter) => {
    const value = filterValue(filter);
    return value === undefined ? { key: filter.key, type: filter.type, operation: filter.operation } : { key: filter.key, type: filter.type, operation: filter.operation, value };
  });
}

export function buildQueryRequest(query: ExplorerQuery, options: { now: number; offset?: string; dry?: boolean }): TelemetryQueryRequest {
  const timeframe = resolveTimeframe(query.range, options.now);
  const calculations = query.calculations.filter(isCompleteCalculation);
  const filters = requestFilters(query.filters);
  const parameters: NonNullable<TelemetryQueryRequest["parameters"]> = {};
  if (query.datasets.length) parameters.datasets = query.datasets;
  if (filters.length) {
    parameters.filters = filters;
    parameters.filterCombination = query.filterCombination;
  }
  if (calculations.length) parameters.calculations = calculations;
  if (query.groupBys.length) parameters.groupBys = query.groupBys;
  const orderBy = query.orderBy;
  if (orderBy && calculations.some((calculation) => calculationAlias(calculation) === orderBy.value)) parameters.orderBy = { value: orderBy.value, order: orderBy.order };
  if (query.needle?.value.trim()) parameters.needle = query.needle;
  if (query.limit) parameters.limit = query.limit;

  const request: TelemetryQueryRequest = { timeframe, view: query.view, parameters };
  request.bucketMs = bucketWidthFor(timeframe.to - timeframe.from, query.bucketMs);
  if (query.view === "events" || query.view === "traces") request.limit = EVENTS_PAGE_SIZE;
  if (options.offset) {
    request.offset = options.offset;
    request.offsetDirection = "next";
  }
  if (options.dry) request.dry = true;
  return request;
}

export function buildKeysRequest(query: ExplorerQuery, options: { now: number; search?: string }): TelemetryKeysRequest {
  const request: TelemetryKeysRequest = { timeframe: resolveTimeframe(query.range, options.now), limit: 200 };
  if (query.datasets.length) request.datasets = query.datasets;
  if (options.search?.trim()) request.keyNeedle = { value: options.search.trim() };
  return request;
}

export function buildValuesRequest(query: ExplorerQuery, options: { now: number; key: string; type: ValueType; search?: string }): TelemetryValuesRequest {
  const request: TelemetryValuesRequest = {
    timeframe: resolveTimeframe(query.range, options.now),
    key: options.key,
    type: options.type,
    limit: 100,
  };
  if (options.key !== "dataset" && query.datasets.length) request.datasets = query.datasets;
  if (options.search?.trim()) request.needle = { value: options.search.trim() };
  return request;
}

export function rangeShortLabel(range: TimeRange): string {
  if (range.kind === "relative") return RELATIVE_PRESETS.find((preset) => preset.ms === range.ms)?.short ?? `${Math.round(range.ms / MINUTE)}m`;
  const format = (ms: number) => `${utcDay(ms)}, ${utcTime(ms).slice(0, 5)}`;
  return `${format(range.from)} to ${format(range.to)} UTC`;
}

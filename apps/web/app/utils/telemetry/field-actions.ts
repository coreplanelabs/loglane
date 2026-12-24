import type { TelemetryGroup } from "./results";
import type { CalculationOperator, ExplorerQuery, Filter, FilterOperation, ValueType } from "./query";

// What a row of an event's JSON can do to the Explorer query (filter on it, group by it, chart it).
// A row is addressed by its path in the event document (`root.$metadata.service`,
// `root.http.route`, `root["key with.dots"]`), which is the query key once `root` is dropped: the source's
// keys are its flattened attributes, `$metadata.*` its fixed fields and `dataset` its dataset.

// The `$metadata` fields the API filters and groups on (FIXED_FIELDS in the API); the others (id, ...)
// are shown but not queryable.
const METADATA_FIELDS = new Set([
  "type",
  "service",
  "level",
  "message",
  "error",
  "messageTemplate",
  "errorTemplate",
  "fingerprint",
  "traceId",
  "spanId",
  "parentSpanId",
  "spanName",
  "transactionName",
  "requestId",
  "url",
  "path",
  "method",
  "metricName",
  "statusCode",
  "duration",
  "traceDuration",
]);

export type FieldRow = { key: string; type: ValueType; value: string | number | boolean | null };

// The query key of a path, or null for a row that is not a field: an array item, the timestamp, or a
// `$metadata` field the API does not know.
export function fieldKey(path: string): string | null {
  if (/\[\d+\]/.test(path)) return null;
  const key = path
    .replace(/^root/, "")
    .replaceAll('["', ".")
    .replaceAll('"]', "")
    .replace(/^\.+|\.+$/g, "");
  if (!key || key === "timestamp") return null;
  if (key.startsWith("$metadata.")) return METADATA_FIELDS.has(key.slice("$metadata.".length)) ? key : null;
  return key;
}

export function fieldRow(path: string, content: unknown): FieldRow | null {
  const key = fieldKey(path);
  if (!key) return null;
  if (content === null) return { key, type: "string", value: null };
  if (typeof content === "number") return { key, type: "number", value: content };
  if (typeof content === "boolean") return { key, type: "boolean", value: content };
  if (typeof content === "string") return { key, type: "string", value: content };
  return null;
}

// A filter on the row; a null value can only be matched by presence.
export function rowFilter(row: FieldRow, operation: FilterOperation): Filter {
  if (operation === "exists" || operation === "is_null") return { key: row.key, type: row.type, operation };
  return { key: row.key, type: row.type, operation, value: String(row.value) };
}

const sameFilter = (a: Filter, b: Filter) => a.key === b.key && a.operation === b.operation && (a.value ?? "") === (b.value ?? "");

// Adds the filter, replacing an opposite one on the same key and value (= against !=, exists against
// missing), so excluding a value that was filtered on flips it instead of matching nothing.
export function withFilter(query: ExplorerQuery, filter: Filter): ExplorerQuery {
  const opposite: Partial<Record<FilterOperation, FilterOperation>> = { eq: "neq", neq: "eq", exists: "is_null", is_null: "exists" };
  const flipped = opposite[filter.operation];
  const filters = query.filters.filter(
    (existing) => !sameFilter(existing, filter) && !(flipped && existing.key === filter.key && existing.operation === flipped && (existing.value ?? "") === (filter.value ?? "")),
  );
  return { ...query, filters: [...filters, filter] };
}

// One value of a group as a filter on its group-by key. A group without the field is matched by its absence.
export function groupFilter(query: Pick<ExplorerQuery, "groupBys">, group: TelemetryGroup, operation: "eq" | "neq"): Filter {
  const type = query.groupBys.find((groupBy) => groupBy.value === group.key)?.type ?? "string";
  const value = group.value as unknown;
  if (value === null || value === undefined || value === "") return { key: group.key, type, operation: operation === "eq" ? "is_null" : "exists" };
  return { key: group.key, type, operation, value: String(value) };
}

// Under "match any" filters an added condition would widen the match instead of narrowing it.
export const canNarrow = (query: Pick<ExplorerQuery, "filters" | "filterCombination">): boolean => query.filterCombination === "and" || query.filters.length <= 1;

// Narrows the query to filters that must all match, or leaves it alone when it cannot be narrowed.
export function withGroup(query: ExplorerQuery, filters: Filter[]): ExplorerQuery {
  if (!canNarrow(query)) return query;
  return filters.reduce(withFilter, { ...query, filterCombination: "and" });
}

// Groups only show on a chart, so grouping moves to the visualisation.
export function withGroupBy(query: ExplorerQuery, row: FieldRow): ExplorerQuery {
  const groupBys = query.groupBys.some((group) => group.value === row.key) ? query.groupBys : [...query.groupBys, { type: row.type, value: row.key }];
  return { ...query, groupBys, view: "calculations" };
}

// Charts the field: a number by the operator, anything else by its distinct values.
export function withCalculation(query: ExplorerQuery, row: FieldRow, operator: CalculationOperator): ExplorerQuery {
  const exists = query.calculations.some((calculation) => calculation.operator === operator && calculation.key === row.key);
  const calculations = exists ? query.calculations : [...query.calculations, { operator, key: row.key, keyType: row.type }];
  return { ...query, calculations, view: "calculations" };
}

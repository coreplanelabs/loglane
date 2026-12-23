import type { CalculationOperator, ExplorerView, FilterOperation, ValueType } from "./query";

export const VIEW_LABELS: Record<ExplorerView, string> = {
  calculations: "Visualisation",
  invocations: "Requests",
  traces: "Traces",
  patterns: "Patterns",
  events: "Raw data",
};

export const OPERATOR_LABELS: Record<CalculationOperator, string> = {
  count: "COUNT",
  uniq: "COUNT DISTINCT",
  sum: "SUM",
  avg: "AVG",
  min: "MIN",
  max: "MAX",
  median: "MEDIAN",
  p001: "P0.1",
  p01: "P1",
  p05: "P5",
  p10: "P10",
  p25: "P25",
  p75: "P75",
  p90: "P90",
  p95: "P95",
  p99: "P99",
  p999: "P99.9",
  stddev: "STDDEV",
  variance: "VARIANCE",
  heatmap: "HEATMAP",
};

export const OPERATION_LABELS: Record<FilterOperation, string> = {
  eq: "=",
  neq: "!=",
  includes: "INCLUDES",
  not_includes: "DOES NOT INCLUDE",
  starts_with: "STARTS WITH",
  ends_with: "ENDS WITH",
  regex: "MATCHES REGEX",
  in: "IN",
  not_in: "NOT IN",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  exists: "EXISTS",
  is_null: "DOES NOT EXIST",
};

const PERCENTILE_SHARES: Partial<Record<CalculationOperator, string>> = {
  p001: "0.1%",
  p01: "1%",
  p05: "5%",
  p10: "10%",
  p25: "25%",
  p75: "75%",
  p90: "90%",
  p95: "95%",
  p99: "99%",
  p999: "99.9%",
};

const OPERATOR_DESCRIPTIONS: Partial<Record<CalculationOperator, string>> = {
  count: "The number of events that match the query.",
  uniq: "The number of different values of a key.",
  sum: "The total of the values of a key.",
  avg: "The mean of the values of a key.",
  min: "The lowest value of a key.",
  max: "The highest value of a key.",
  median: "The middle value of a key. Half of the values are lower and half are higher.",
  stddev: "How far the values of a key are from their mean.",
  variance: "The square of the standard deviation of a key.",
  heatmap: "How the values of a key are spread over time. Drag a box on it to find what sets those events apart.",
};

export function operatorDescription(operator: CalculationOperator): string {
  const share = PERCENTILE_SHARES[operator];
  if (share) return `The value of a key that is higher than ${share} of the values.`;
  return OPERATOR_DESCRIPTIONS[operator] ?? "";
}

export const OPERATION_DESCRIPTIONS: Record<FilterOperation, string> = {
  eq: "The value is equal to the value you give.",
  neq: "The value is not equal to the value you give.",
  includes: "The text contains the value you give.",
  not_includes: "The text does not contain the value you give.",
  starts_with: "The text starts with the value you give.",
  ends_with: "The text ends with the value you give.",
  regex: "The text matches the regular expression you give.",
  in: "The value is one of the values you give.",
  not_in: "The value is none of the values you give.",
  gt: "The value is greater than the value you give.",
  gte: "The value is greater than or equal to the value you give.",
  lt: "The value is less than the value you give.",
  lte: "The value is less than or equal to the value you give.",
  exists: "The event has the key.",
  is_null: "The event does not have the key.",
};

export const SECTION_TOOLTIPS = {
  datasets: "Select the datasets to query.",
  visualize: "Calculate values from your events, such as a count or a percentile.",
  filter: "Keep only the events that match these conditions.",
  search: "Find the events that contain a text or match a regular expression.",
  groupBy: "Split the results by the values of a key.",
  orderBy: "Sort the results of the query.",
} as const;

// A row in a builder picker: lime tint under the pointer or keyboard, solid lime when it is the current choice.
export const PICKER_ITEM = "data-highlighted:text-primary data-highlighted:before:bg-primary/10 dark:data-highlighted:before:bg-primary/10";
export const PICKER_ITEM_CURRENT =
  "text-(--ui-text-inverted) before:bg-primary data-highlighted:text-(--ui-text-inverted) data-highlighted:before:bg-primary dark:data-highlighted:before:bg-primary";

export const TYPE_LETTERS: Record<ValueType, string> = { string: "S", number: "N", boolean: "B" };

const STRING_OPERATIONS: FilterOperation[] = ["eq", "neq", "includes", "not_includes", "starts_with", "ends_with", "regex", "in", "not_in", "exists", "is_null"];
const NUMBER_OPERATIONS: FilterOperation[] = ["eq", "neq", "gt", "gte", "lt", "lte", "in", "not_in", "exists", "is_null"];
const BOOLEAN_OPERATIONS: FilterOperation[] = ["eq", "neq", "exists", "is_null"];

export function operationsFor(type: ValueType): FilterOperation[] {
  if (type === "number") return NUMBER_OPERATIONS;
  if (type === "boolean") return BOOLEAN_OPERATIONS;
  return STRING_OPERATIONS;
}

// Counting works on any key; every other statistic needs numbers.
export function operatorNeedsNumber(operator: CalculationOperator): boolean {
  return operator !== "count" && operator !== "uniq";
}

// A value in a builder card that opens a picker or takes typed text in place.
export const BUILDER_FIELD =
  "inline-flex h-6 items-center gap-1.5 rounded px-1.5 text-xs text-(--ui-text) hover:bg-(--ui-bg-hover) focus-visible:bg-(--ui-bg-hover) focus-visible:outline-none";

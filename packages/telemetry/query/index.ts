export const VALUE_TYPES = ["string", "number", "boolean"] as const;
export type ValueType = (typeof VALUE_TYPES)[number];

export const FILTER_OPERATIONS = [
  "includes",
  "not_includes",
  "starts_with",
  "ends_with",
  "regex",
  "exists",
  "is_null",
  "in",
  "not_in",
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
] as const;
export type FilterOperation = (typeof FILTER_OPERATIONS)[number];

export const COMPARISON_OPERATIONS = ["eq", "neq", "gt", "gte", "lt", "lte"] as const;
export type ComparisonOperation = (typeof COMPARISON_OPERATIONS)[number];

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

export const VIEWS = ["events", "calculations", "traces", "invocations", "patterns"] as const;
export type View = (typeof VIEWS)[number];

export const MAX_FILTER_DEPTH = 4;

export type FilterLeaf = { kind?: "filter"; key: string; operation: FilterOperation; type: ValueType; value?: string | number | boolean };
export type FilterGroup = { kind: "group"; filterCombination: "and" | "or"; filters: Array<FilterLeaf | FilterGroup> };
export type FilterNode = FilterLeaf | FilterGroup;

export type Calculation = { operator: CalculationOperator; key?: string; keyType?: ValueType; alias?: string };
export type GroupBy = { type: ValueType; value: string };
export type Having = { key: string; operation: ComparisonOperation; value: number };
export type Needle = { value: string; isRegex?: boolean; matchCase?: boolean };
export type OrderBy = { value: string; order?: "asc" | "desc" };
export type Timeframe = { from: number; to: number };

export type QueryParameters = {
  datasets?: string[];
  filters?: FilterNode[];
  filterCombination?: "and" | "or";
  calculations?: Calculation[];
  groupBys?: GroupBy[];
  havings?: Having[];
  orderBy?: OrderBy;
  needle?: Needle;
  limit?: number;
};

// What the query engine runs: a request body plus the workspace whose events it reads. The workspace comes
// from the URL (/api/v1/telemetry/{workspaceId}/…), never from the body, so the body types leave it out.
export type InWorkspace<T> = T & { workspaceId: string };

export type QueryRequest = {
  timeframe: Timeframe;
  view: View;
  parameters?: QueryParameters;
  granularity?: number;
  bucketMs?: number;
  limit?: number;
  offset?: string;
  offsetDirection?: "next" | "prev";
  dry?: boolean;
};

export type KeysRequest = { timeframe: Timeframe; datasets?: string[]; filters?: FilterNode[]; keyNeedle?: Needle; limit?: number };
export type ValuesRequest = {
  timeframe: Timeframe;
  key: string;
  type: ValueType;
  datasets?: string[];
  filters?: FilterNode[];
  needle?: Needle;
  limit?: number;
};

export type Engine = "lake" | "fast-path";

export type Group = { key: string; value: string | number | boolean };
export type Aggregate = { value: number; count: number; interval: number; sampleInterval: number; groups: Group[] };
export type SeriesPoint = { time: string; data: Aggregate[] };
export type Statistics = { elapsed: number; rows_read: number; bytes_read: number; abr_level: number; engine: Engine };

export type EventMetadata = {
  id: string;
  type?: string;
  service?: string;
  level?: string;
  message?: string;
  error?: string;
  messageTemplate?: string;
  errorTemplate?: string;
  fingerprint?: string;
  issueId?: string;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  spanName?: string;
  transactionName?: string;
  requestId?: string;
  url?: string;
  path?: string;
  method?: string;
  metricName?: string;
  environment?: string;
  version?: string;
  isError?: boolean;
  statusCode?: number;
  duration?: number;
  traceDuration?: number;
  startTime?: number;
  endTime?: number;
  truncated?: boolean;
};

export type TelemetryEvent = {
  $metadata: EventMetadata;
  dataset: string;
  timestamp: number;
  source: Record<string, string | number | boolean>;
};

// A heatmap: how many events fell in each time bucket and value bin. The value axis runs from `min` to
// `max` in `bins` equal bins (a value at `max` is in the last); `cells` lists only the non-empty ones.
// `count` is every event with the value; the time buckets are the run's (startMs, grainMs).
export type HeatmapResult = {
  min: number;
  max: number;
  bins: number;
  startMs: number;
  grainMs: number;
  buckets: number;
  count: number;
  cells: Array<{ bucketMs: number; bin: number; count: number }>;
};

// A heatmap's `summary`: the count and exact percentiles of its key, one total per group of the query.
export type CalculationSummary = { alias: string; calculation: string; aggregates: Aggregate[] };

export type CalculationResult = { alias: string; calculation: string; aggregates: Aggregate[]; series: SeriesPoint[]; heatmap?: HeatmapResult; summary?: CalculationSummary[] };

// Outliers: what sets the events of a selection (a box on a heatmap, or a time span) apart from the
// rest of the query's events. Each dimension lists its values' shares in each; dimensions are ranked
// by how far apart the two distributions are (half the sum of the share differences, 0 to 1).
export type OutlierSelection = { from: number; to: number; key?: string; min?: number; max?: number };
export type OutlierValue = { value: string; selection: number; baseline: number; selectionShare: number; baselineShare: number };
export type OutlierDimension = {
  key: string;
  type: ValueType;
  score: number;
  // Numbers with many values are binned: each value is a range "lo – hi".
  binned: boolean;
  values: OutlierValue[];
};
// A pattern broken down by its placeholders: the values each held in a sample of the pattern's events.
export type PatternTokensRequest = {
  timeframe: Timeframe;
  datasets?: string[];
  filters?: FilterNode[];
  filterCombination?: "and" | "or";
  needle?: Needle;
  pattern: string;
  field: PatternResult["field"];
};
export type PatternTokenValue = { value: string; count: number; ratio: number; p90DurationMs: number | null; filter: PatternResult["filter"] };
export type PatternToken = { position: number; placeholder: string; word: number; distinct: number; values: PatternTokenValue[] };
export type PatternTokensResult = { sampled: number; matched: number; tokens: PatternToken[] };
// What a snapshot freezes of one pattern, so its slideover opens without a live query: its newest events, with
// their histogram, and its tokens.
export type PatternCapture = {
  events: { events: TelemetryEvent[]; series: SeriesPoint[]; count: number; hasMore: boolean };
  tokens: PatternTokensResult | null;
};

export type OutliersRequest = {
  timeframe: Timeframe;
  datasets?: string[];
  filters?: FilterNode[];
  filterCombination?: "and" | "or";
  needle?: Needle;
  selection: OutlierSelection;
};
export type OutliersResult = {
  selection: { count: number; sampled: number };
  baseline: { count: number; sampled: number };
  dimensions: OutlierDimension[];
  statistics: Statistics;
};
export type TraceSummary = {
  traceId: string;
  rootSpanName: string;
  rootTransactionName: string;
  service: string[];
  spans: number;
  errors: string[];
  traceStartMs: number;
  traceEndMs: number;
  traceDurationMs: number;
};
// A pattern merges message or error templates (`field`) that differ only where it has `<*>`; `templates`
// lists them, and `filter` finds the pattern's events.
export type PatternResult = {
  pattern: string;
  field: "messageTemplate" | "errorTemplate";
  templates: string[];
  filter: { key: string; type: "string"; operation: "eq" | "regex"; value: string };
  service: string;
  count: number;
  series: SeriesPoint[];
};

export type QueryResult = {
  run: { id: string; view: View; granularity: number; timeframe: Timeframe; status: "COMPLETED"; dry: boolean; sql?: string[] };
  statistics: Statistics;
  events?: { events: TelemetryEvent[]; count: number; hasMore: boolean; fields: Array<{ key: string; type: ValueType }>; series: SeriesPoint[] };
  calculations?: CalculationResult[];
  traces?: TraceSummary[];
  invocations?: Record<string, TelemetryEvent[]>;
  patterns?: PatternResult[];
};

export type KeyItem = { key: string; type: ValueType; lastSeenAt: number };
export type ValueItem = { key: string; type: ValueType; value: string | number | boolean; dataset: string; count: number };

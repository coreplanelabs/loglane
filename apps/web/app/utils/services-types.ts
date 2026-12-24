import type { CalculationResult, FilterNode, Timeframe } from "@loglane/telemetry/query";
import type { ChartCalculation } from "~/utils/telemetry/results";
import { defaultExplorerQuery, type ExplorerQuery, type Filter, type GroupBy, type TimeRange } from "~/utils/telemetry/query";

// ---------- API shapes (apps/api/src/services) ----------

export type ServiceBasis = "entry" | "all";
export type ServicePoint = { time: number; requests: number; errors: number; p90: number | null };
export type ServiceSummary = {
  service: string;
  basis: ServiceBasis;
  requests: number;
  errors: number;
  errorRate: number;
  perMinute: number;
  p50: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  avg: number | null;
  lastSeenAt: number | null;
  series: ServicePoint[];
};
export type ServicesResult = { timeframe: Timeframe; bucketMs: number; services: ServiceSummary[] };

export const BREAKDOWNS = ["endpoints", "operations", "dependencies"] as const;
export type Breakdown = (typeof BREAKDOWNS)[number];
export type BreakdownRow = {
  groups: Record<string, string | null>;
  requests: number;
  errors: number;
  errorRate: number;
  perMinute: number;
  p50: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  avg: number | null;
};
export type BreakdownResult = { breakdown: Breakdown; groupKeys: Array<{ column: string; key: string }>; rows: BreakdownRow[] };

export type NodeType = "service" | "database" | "http" | "queue" | "rpc";
export type Health = "healthy" | "degraded" | "error";
export type MapNode = {
  id: string;
  type: NodeType;
  name: string;
  system: string | null;
  requests: number;
  errors: number;
  perMinute: number;
  errorRate: number;
  avgDurationMs: number | null;
  /** The 90th percentile duration. */
  p90Ms?: number | null;
  health: Health;
  /** The service's SDK language (telemetry.sdk.language), when its spans name one. */
  language?: string | null;
  /** Its traffic over the window, oldest first. */
  series?: number[];
};
export type MapEdge = { id: string; source: string; target: string; callCount: number; errorCount: number; errorRate: number; perMinute: number; avgDurationMs: number | null };
export type ServiceMap = { timeframe: Timeframe; nodes: MapNode[]; edges: MapEdge[]; sample: { spans: number; limit: number; truncated: boolean; from: number; to: number } };

export type MetricType = "gauge" | "sum" | "histogram" | "exponential_histogram" | "summary" | "unknown";
export type MetricInfo = {
  name: string;
  type: MetricType;
  temporality: "delta" | "cumulative" | null;
  monotonic: boolean | null;
  unit: string | null;
  points: number;
  lastSeenAt: number | null;
  services: string[];
};
export type MetricMode = "rate" | "increase" | "percentile";
export type MetricSeriesRequest = {
  metric: string;
  timeframe: Timeframe;
  mode: MetricMode;
  field?: string;
  quantiles?: number[];
  bucketMs?: number;
  groupBy?: GroupBy;
  filters?: FilterNode[];
  datasets?: string[];
};
export type MetricSeriesResult = { calculations: CalculationResult[]; points: number; limit: number; truncated: boolean; skipped: number };

// ---------- labels and formatting ----------

export const BREAKDOWN_LABELS: Record<Breakdown, string> = { endpoints: "Endpoints", operations: "Operations", dependencies: "Dependencies" };
export const NODE_TYPE_LABELS: Record<NodeType, string> = { service: "Service", database: "Database", http: "HTTP", queue: "Queue", rpc: "RPC" };
export const METRIC_TYPE_LABELS: Record<MetricType, string> = {
  gauge: "Gauge",
  sum: "Sum",
  histogram: "Histogram",
  exponential_histogram: "Exponential histogram",
  summary: "Summary",
  unknown: "Unknown",
};
export const HEALTH_LABELS: Record<Health, string> = { healthy: "Healthy", degraded: "Degraded", error: "Failing" };
// The UI's semantic colors: success, warning, error.
export const HEALTH_COLORS: Record<Health, string> = { healthy: "var(--ui-success)", degraded: "var(--ui-warning)", error: "var(--ui-error)" };

export function healthOf(errorRate: number): Health {
  if (errorRate > 0.05) return "error";
  if (errorRate > 0.01) return "degraded";
  return "healthy";
}

export function formatPercent(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "0%";
  const percent = rate * 100;
  if (percent < 0.1) return "<0.1%";
  return `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
}

// A rate, from the API's per-minute figure, in requests per second: "12 rps", "0.05 rps", "<0.001 rps".
export function formatRate(perMinute: number): string {
  if (!Number.isFinite(perMinute) || perMinute <= 0) return "0 rps";
  const perSecond = perMinute / 60;
  if (perSecond < 0.001) return "<0.001 rps";
  if (perSecond < 1) return `${Number(perSecond.toFixed(3))} rps`;
  if (perSecond < 10) return `${perSecond.toFixed(1)} rps`;
  if (perSecond < 10_000) return `${Math.round(perSecond).toLocaleString("en-US")} rps`;
  return `${(perSecond / 1000).toFixed(1)}k rps`;
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  if (ms < 1) return `${ms.toFixed(2)}ms`;
  if (ms < 1000) return `${ms < 10 ? ms.toFixed(1) : Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`;
  return `${(ms / 60_000).toFixed(1)}m`;
}

// Traffic in at most `max` points, for a small chart: neighbouring buckets are added together.
export function mergeTraffic(points: ServicePoint[], max: number): Pick<ServicePoint, "requests" | "errors">[] {
  const size = Math.max(1, Math.ceil(points.length / max));
  const merged: Pick<ServicePoint, "requests" | "errors">[] = [];
  points.forEach((point, index) => {
    const last = merged.at(-1);
    if (!last || index % size === 0) merged.push({ requests: point.requests, errors: point.errors });
    else {
      last.requests += point.requests;
      last.errors += point.errors;
    }
  });
  return merged;
}

// A service's per-bucket numbers as one line for the shared chart, named by `label`.
export function pointChart(points: ServicePoint[], label: string, value: (point: ServicePoint) => number | null): ChartCalculation[] {
  const groups = [{ key: "series", value: label }];
  const aggregate = (v: number, count: number) => ({ value: v, count, groups, groupKey: "series" });
  return [
    {
      alias: label,
      calculation: label,
      aggregates: [aggregate(0, points.length)],
      series: points.map((point) => {
        const v = value(point);
        return { time: new Date(point.time).toISOString(), data: v === null ? [] : [aggregate(v, point.requests)] };
      }),
    },
  ];
}

// ---------- Explorer links ----------

export type ServiceMetric = "requests" | "errors" | "p50" | "p90" | "p95" | "p99" | "avg";

const SPAN_FILTER: Filter = { key: "$metadata.type", type: "string", operation: "eq", value: "span" };
export const ENTRY_FILTER: Filter = { key: "$span.kind", type: "string", operation: "in", value: "server,consumer" };
export const ERROR_FILTER: Filter = { key: "$metadata.level", type: "string", operation: "eq", value: "error" };

export function serviceFilters(service: string, basis: ServiceBasis = "entry"): Filter[] {
  return [SPAN_FILTER, { key: "$metadata.service", type: "string", operation: "eq", value: service }, ...(basis === "entry" ? [ENTRY_FILTER] : [])];
}

function metricCalculation(metric: ServiceMetric): ExplorerQuery["calculations"][number] {
  if (metric === "requests" || metric === "errors") return { operator: "count" };
  return { operator: metric === "p50" ? "median" : metric, key: "$metadata.duration", keyType: "number" };
}

function spanQuery(range: TimeRange, filters: Filter[], metric: ServiceMetric, groupBys: GroupBy[] = []): ExplorerQuery {
  return {
    ...defaultExplorerQuery(),
    range,
    filters: metric === "errors" ? [...filters, ERROR_FILTER] : filters,
    calculations: [metricCalculation(metric)],
    groupBys,
  };
}

// One service's metric, as the services pages compute it.
export function serviceQuery(service: string, basis: ServiceBasis, metric: ServiceMetric, range: TimeRange): ExplorerQuery {
  return spanQuery(range, serviceFilters(service, basis), metric);
}

// Every service's metric, grouped by service.
export function servicesQuery(metric: ServiceMetric, range: TimeRange): ExplorerQuery {
  return spanQuery(range, [SPAN_FILTER, ENTRY_FILTER], metric, [{ type: "string", value: "$metadata.service" }]);
}

const BREAKDOWN_FILTERS: Record<Breakdown, Filter[]> = {
  endpoints: [ENTRY_FILTER, { key: "$span.route", type: "string", operation: "exists" }],
  operations: [],
  dependencies: [
    { key: "$span.kind", type: "string", operation: "in", value: "client,producer" },
    { key: "$span.targetType", type: "string", operation: "exists" },
  ],
};

// The column that names a breakdown row: a dependency's target, an endpoint's route, else the first.
export function breakdownNameColumn(columns: string[]): string | undefined {
  return columns.find((column) => column === "target") ?? columns.find((column) => column === "route") ?? columns[0];
}

// A breakdown's metric for every group, or for one row when `row` is given.
export function breakdownQuery(
  service: string,
  breakdown: Breakdown,
  groupKeys: Array<{ column: string; key: string }>,
  metric: ServiceMetric,
  range: TimeRange,
  row?: BreakdownRow,
): ExplorerQuery {
  const filters = [...serviceFilters(service, "all"), ...BREAKDOWN_FILTERS[breakdown]];
  if (row) {
    for (const group of groupKeys) {
      const value = row.groups[group.column];
      filters.push(value === null || value === undefined ? { key: group.key, type: "string", operation: "is_null" } : { key: group.key, type: "string", operation: "eq", value });
    }
  }
  return spanQuery(range, filters, metric, row ? [] : groupKeys.map((group) => ({ type: "string", value: group.key })));
}

export const exploreLink = (query: ExplorerQuery, encode: (query: ExplorerQuery) => string) => ({ path: "/explore", query: { q: encode(query) } });

// ---------- metrics explorer ----------

export const ENGINE_AGGREGATIONS = ["avg", "sum", "min", "max", "count"] as const;
export type EngineAggregation = (typeof ENGINE_AGGREGATIONS)[number];
export const PERCENTILES = [0.5, 0.9, 0.95, 0.99] as const;

export type MetricAggregation = EngineAggregation | "rate" | "increase" | "percentiles";

// What makes sense for each type: counters get rate and increase, explicit-bucket histograms get
// percentiles from their buckets, everything gets the plain statistics of a numeric field.
export function aggregationsFor(metric: Pick<MetricInfo, "type" | "monotonic">): MetricAggregation[] {
  if (metric.type === "sum") return metric.monotonic === false ? [...ENGINE_AGGREGATIONS] : ["rate", "increase", ...ENGINE_AGGREGATIONS];
  if (metric.type === "histogram") return ["percentiles", "rate", "increase", ...ENGINE_AGGREGATIONS];
  if (metric.type === "exponential_histogram") return ["rate", "increase", ...ENGINE_AGGREGATIONS];
  if (metric.type === "summary") return [...ENGINE_AGGREGATIONS];
  return [...ENGINE_AGGREGATIONS];
}

export function defaultAggregation(metric: Pick<MetricInfo, "type" | "monotonic">): MetricAggregation {
  return aggregationsFor(metric)[0] ?? "avg";
}

// The numeric field each type keeps its measurement in.
export function defaultField(type: MetricType): string {
  if (type === "histogram" || type === "exponential_histogram" || type === "summary") return "count";
  return "value";
}

export const metricFilter = (metric: string): Filter => ({ key: "$metadata.metricName", type: "string", operation: "eq", value: metric });

// A calculations query over the metric's points: the Explorer link, and the widget added to a dashboard.
export function metricExplorerQuery(
  metric: string,
  field: string,
  aggregation: EngineAggregation,
  range: TimeRange,
  options: { groupBy?: GroupBy; filters?: Filter[] } = {},
): ExplorerQuery {
  return {
    ...defaultExplorerQuery(),
    range,
    filters: [metricFilter(metric), ...(options.filters ?? [])],
    calculations: [aggregation === "count" ? { operator: "count" } : { operator: aggregation, key: field, keyType: "number" }],
    groupBys: options.groupBy ? [options.groupBy] : [],
  };
}

// ---------- service map ----------

export const MAP_NODE_WIDTH = 272;
export const MAP_NODE_HEIGHT = 112;
// Wide enough between layers for an edge label to sit on the last straight run before a node.
const LAYER_GAP = 140;
const ROW_GAP = 28;

// The focused nodes and everything within `hops` calls of any of them: several foci draw the union of their
// neighbourhoods. Ids that are not on the map are ignored, and with none left the whole map shows.
export function focusGraph(nodes: MapNode[], edges: MapEdge[], focus: string | readonly string[] | null, hops: number): { nodes: MapNode[]; edges: MapEdge[] } {
  const seeds = (focus === null ? [] : typeof focus === "string" ? [focus] : focus).filter((id) => nodes.some((node) => node.id === id));
  if (seeds.length === 0) return { nodes, edges };
  const neighbours = new Map<string, string[]>();
  for (const edge of edges) {
    neighbours.set(edge.source, [...(neighbours.get(edge.source) ?? []), edge.target]);
    neighbours.set(edge.target, [...(neighbours.get(edge.target) ?? []), edge.source]);
  }
  const kept = new Set(seeds);
  let frontier = [...kept];
  for (let hop = 0; hop < hops; hop++) {
    const next: string[] = [];
    for (const id of frontier)
      for (const other of neighbours.get(id) ?? [])
        if (!kept.has(other)) {
          kept.add(other);
          next.push(other);
        }
    frontier = next;
  }
  return { nodes: nodes.filter((node) => kept.has(node.id)), edges: edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target)) };
}

// A layered left-to-right layout: callers to the left of what they call. Each node's layer is its
// longest call path from a node nobody calls (cycles are broken at the edge that closes them), and
// each layer is ordered by where its callers sit, to keep edges from crossing.
export function layoutMap(nodes: MapNode[], edges: MapEdge[]): Map<string, { x: number; y: number }> {
  const ids = nodes.map((node) => node.id);
  const outgoing = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const edge of edges) if (outgoing.has(edge.source) && outgoing.has(edge.target) && edge.source !== edge.target) outgoing.get(edge.source)?.push(edge.target);

  // Depth-first, dropping edges back into the current path, gives a DAG.
  const dag = new Map<string, string[]>(ids.map((id) => [id, []]));
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string) => {
    state.set(id, "visiting");
    for (const next of outgoing.get(id) ?? []) {
      if (state.get(next) === "visiting") continue;
      dag.get(id)?.push(next);
      if (!state.has(next)) visit(next);
    }
    state.set(id, "done");
  };
  const hasCaller = new Set(edges.map((edge) => edge.target));
  for (const id of [...ids.filter((id) => !hasCaller.has(id)), ...ids]) if (!state.has(id)) visit(id);

  const layer = new Map<string, number>(ids.map((id) => [id, 0]));
  const order = topological(ids, dag);
  for (const id of order) for (const next of dag.get(id) ?? []) layer.set(next, Math.max(layer.get(next) ?? 0, (layer.get(id) ?? 0) + 1));

  const layers: string[][] = [];
  for (const id of order) {
    const index = layer.get(id) ?? 0;
    layers[index] = [...(layers[index] ?? []), id];
  }
  const callers = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [source, targets] of dag) for (const target of targets) callers.get(target)?.push(source);
  const position = new Map<string, number>();
  layers.forEach((members, index) => {
    if (index > 0) {
      const weight = (id: string) => {
        const ups = callers.get(id) ?? [];
        return ups.length ? ups.reduce((sum, up) => sum + (position.get(up) ?? 0), 0) / ups.length : Number.POSITIVE_INFINITY;
      };
      members.sort((a, b) => weight(a) - weight(b));
    }
    members.forEach((id, row) => {
      position.set(id, row);
    });
  });

  const tallest = Math.max(1, ...layers.map((members) => members?.length ?? 0));
  const result = new Map<string, { x: number; y: number }>();
  layers.forEach((members, index) => {
    const offset = ((tallest - members.length) * (MAP_NODE_HEIGHT + ROW_GAP)) / 2;
    members.forEach((id, row) => {
      result.set(id, { x: index * (MAP_NODE_WIDTH + LAYER_GAP), y: offset + row * (MAP_NODE_HEIGHT + ROW_GAP) });
    });
  });
  return result;
}

function topological(ids: string[], dag: Map<string, string[]>): string[] {
  const indegree = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const targets of dag.values()) for (const target of targets) indegree.set(target, (indegree.get(target) ?? 0) + 1);
  const queue = ids.filter((id) => (indegree.get(id) ?? 0) === 0);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift() as string;
    order.push(id);
    for (const next of dag.get(id) ?? []) {
      indegree.set(next, (indegree.get(next) ?? 0) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  return order;
}

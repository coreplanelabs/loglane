import type { Timeframe } from "@loglane/telemetry/query";
import { QueryRunner } from "../engine/clients";
import { toNumber } from "../engine/mapping";
import type { EngineDeps } from "../engine/run-query";
import { validateScope } from "../engine/validate";
import { listServices, perMinute, rate, type ServiceSummary } from "./services";
import { mapSpansSql } from "./sql";

type Row = Record<string, unknown>;

export const DEFAULT_MAP_SPANS = 20_000;
export const MAX_MAP_SPANS = 25_000;

export type MapSpan = {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  service: string;
  // The kind as written or inferred (always set), and the kind as written (null when inferred).
  kind: string;
  kindAttr: string | null;
  durationMs: number | null;
  error: boolean;
  targetType: string | null;
  target: string | null;
  system: string | null;
  tsMs: number;
  language: string | null;
};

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
  // The 90th percentile duration: the services query's for a service it covers, else the sample's.
  p90Ms: number | null;
  health: Health;
  // The language of a service's SDK, the one most of its spans name (telemetry.sdk.language); null when none.
  language: string | null;
  // Its traffic over the window, oldest first: the services query's requests per bucket for a service it
  // covers, else the sampled calls in MAP_SERIES_BUCKETS even buckets.
  series: number[];
};

export const MAP_SERIES_BUCKETS = 24;

// The q-quantile of the values, nearest rank; null for none.
export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] ?? null;
}

export type MapEdge = {
  id: string;
  source: string;
  target: string;
  callCount: number;
  errorCount: number;
  errorRate: number;
  perMinute: number;
  avgDurationMs: number | null;
};

export type ServiceMap = {
  timeframe: Timeframe;
  nodes: MapNode[];
  edges: MapEdge[];
  sample: { spans: number; limit: number; truncated: boolean; from: number; to: number };
};

// Healthy up to 1% errors, degraded up to 5%, error above.
export function healthOf(errorRate: number): Health {
  if (errorRate > 0.05) return "error";
  if (errorRate > 0.01) return "degraded";
  return "healthy";
}

const text = (value: unknown) => (value === null || value === undefined || value === "" ? null : String(value));

export function toMapSpan(row: Row): MapSpan | null {
  const traceId = text(row.traceId);
  const spanId = text(row.spanId);
  const service = text(row.service);
  if (!traceId || !spanId || !service) return null;
  return {
    traceId,
    spanId,
    parentSpanId: text(row.parentSpanId),
    service,
    kind: text(row.kind) ?? "internal",
    kindAttr: text(row.kindAttr),
    durationMs: toNumber(row.durationMs) ?? null,
    error: toNumber(row.err) === 1,
    targetType: text(row.targetType),
    target: text(row.target),
    system: text(row.system),
    tsMs: toNumber(row.tsMs) ?? 0,
    language: text(row.language),
  };
}

const CALLER_KINDS = new Set(["client", "producer"]);
const CALLEE_KINDS = new Set(["server", "consumer"]);
export const serviceNodeId = (service: string) => `service:${service}`;
export const externalNodeId = (type: string, name: string) => `${type}:${name}`;

// Whether parent → child is a call between services. When both spans carry a written kind, only a
// client or producer calling a server or consumer counts. Without one, any span of another service does.
export function isServiceCall(parent: MapSpan, child: MapSpan): boolean {
  if (parent.service === child.service) return false;
  if (parent.kindAttr && child.kindAttr) return CALLER_KINDS.has(parent.kindAttr) && CALLEE_KINDS.has(child.kindAttr);
  return true;
}

type EdgeAccumulator = { source: string; target: string; calls: number; errors: number; durationSum: number; durations: number; samples: number[] };
type NodeAccumulator = {
  id: string;
  type: NodeType;
  name: string;
  system: string | null;
  requests: number;
  errors: number;
  durationSum: number;
  durations: number;
  samples: number[];
  languages: Map<string, number>;
  buckets: number[];
};

// The join Basin SQL cannot do: each span finds its parent by (traceId, parentSpanId) among the sampled
// spans. A cross-service parent makes a service edge; a client span that names a database, queue, RPC
// service or host, and has no child in another service, makes an edge to that external node.
export function buildServiceMap(spans: MapSpan[], window: { from: number; to: number }, services: ServiceSummary[] = []): Pick<ServiceMap, "nodes" | "edges"> {
  const byKey = new Map<string, MapSpan>();
  for (const span of spans) byKey.set(`${span.traceId}:${span.spanId}`, span);

  const edges = new Map<string, EdgeAccumulator>();
  const nodes = new Map<string, NodeAccumulator>();
  const remoteCallers = new Set<string>();
  const windowMs = Math.max(1, window.to - window.from);
  const bucketOf = (tsMs: number) => Math.min(MAP_SERIES_BUCKETS - 1, Math.max(0, Math.floor(((tsMs - window.from) / windowMs) * MAP_SERIES_BUCKETS)));

  const node = (id: string, type: NodeType, name: string, system: string | null) => {
    let current = nodes.get(id);
    if (!current) {
      current = { id, type, name, system, requests: 0, errors: 0, durationSum: 0, durations: 0, samples: [], languages: new Map(), buckets: new Array(MAP_SERIES_BUCKETS).fill(0) };
      nodes.set(id, current);
    }
    return current;
  };
  const addEdge = (source: string, target: string, error: boolean, durationMs: number | null) => {
    const id = `${source}->${target}`;
    let edge = edges.get(id);
    if (!edge) {
      edge = { source, target, calls: 0, errors: 0, durationSum: 0, durations: 0, samples: [] };
      edges.set(id, edge);
    }
    edge.calls += 1;
    if (error) edge.errors += 1;
    if (durationMs !== null) {
      edge.durationSum += durationMs;
      edge.durations += 1;
      edge.samples.push(durationMs);
    }
  };

  // Every service the window saw is on the map, connected or not.
  for (const summary of services) node(serviceNodeId(summary.service), "service", summary.service, null);

  for (const span of spans) {
    const self = node(serviceNodeId(span.service), "service", span.service, null);
    if (span.language) self.languages.set(span.language, (self.languages.get(span.language) ?? 0) + 1);
    if (!span.parentSpanId || CALLEE_KINDS.has(span.kind)) self.buckets[bucketOf(span.tsMs)] = (self.buckets[bucketOf(span.tsMs)] ?? 0) + 1;
    if (!span.parentSpanId) continue;
    const parent = byKey.get(`${span.traceId}:${span.parentSpanId}`);
    if (!parent || !isServiceCall(parent, span)) continue;
    remoteCallers.add(`${parent.traceId}:${parent.spanId}`);
    node(serviceNodeId(parent.service), "service", parent.service, null);
    // The caller's own span times the call as the caller saw it, network included, when it is a client span.
    const duration = CALLER_KINDS.has(parent.kind) ? parent.durationMs : span.durationMs;
    addEdge(serviceNodeId(parent.service), self.id, span.error || parent.error, duration);
  }

  for (const span of spans) {
    if (!CALLER_KINDS.has(span.kind) || !span.targetType || !span.target) continue;
    if (remoteCallers.has(`${span.traceId}:${span.spanId}`)) continue;
    const type = (["database", "http", "queue", "rpc"] as const).find((candidate) => candidate === span.targetType);
    if (!type) continue;
    const target = node(externalNodeId(type, span.target), type, span.target, span.system);
    target.requests += 1;
    target.buckets[bucketOf(span.tsMs)] = (target.buckets[bucketOf(span.tsMs)] ?? 0) + 1;
    if (span.error) target.errors += 1;
    if (span.durationMs !== null) {
      target.durationSum += span.durationMs;
      target.durations += 1;
      target.samples.push(span.durationMs);
    }
    addEdge(serviceNodeId(span.service), target.id, span.error, span.durationMs);
  }

  // A service node takes the exact numbers of its entry spans over the whole window when the
  // services query has them, and otherwise what the sample saw arrive from other services.
  const exact = new Map(services.map((summary) => [serviceNodeId(summary.service), summary]));
  const incoming = new Map<string, { calls: number; errors: number; durationSum: number; durations: number; samples: number[] }>();
  for (const edge of edges.values()) {
    const current = incoming.get(edge.target) ?? { calls: 0, errors: 0, durationSum: 0, durations: 0, samples: [] };
    current.calls += edge.calls;
    current.errors += edge.errors;
    current.durationSum += edge.durationSum;
    current.durations += edge.durations;
    current.samples.push(...edge.samples);
    incoming.set(edge.target, current);
  }

  const languageOf = (accumulator: NodeAccumulator) => [...accumulator.languages.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const mapNodes: MapNode[] = [...nodes.values()].map((accumulator) => {
    const summary = exact.get(accumulator.id);
    if (accumulator.type === "service" && summary) {
      return {
        id: accumulator.id,
        type: "service",
        name: accumulator.name,
        system: null,
        requests: summary.requests,
        errors: summary.errors,
        perMinute: summary.perMinute,
        errorRate: summary.errorRate,
        avgDurationMs: summary.avg,
        p90Ms: summary.p90,
        health: healthOf(summary.errorRate),
        language: languageOf(accumulator),
        series: summary.series.length ? summary.series.map((point) => point.requests) : accumulator.buckets,
      };
    }
    const seen = accumulator.type === "service" ? (incoming.get(accumulator.id) ?? { calls: 0, errors: 0, durationSum: 0, durations: 0, samples: [] }) : null;
    const requests = seen ? seen.calls : accumulator.requests;
    const errors = seen ? seen.errors : accumulator.errors;
    const durationSum = seen ? seen.durationSum : accumulator.durationSum;
    const durations = seen ? seen.durations : accumulator.durations;
    const samples = seen ? seen.samples : accumulator.samples;
    const errorRate = rate(errors, requests);
    return {
      id: accumulator.id,
      type: accumulator.type,
      name: accumulator.name,
      system: accumulator.system,
      requests,
      errors,
      perMinute: perMinute(requests, windowMs),
      errorRate,
      avgDurationMs: durations > 0 ? durationSum / durations : null,
      p90Ms: quantile(samples, 0.9),
      health: healthOf(errorRate),
      language: accumulator.type === "service" ? languageOf(accumulator) : null,
      series: accumulator.buckets,
    };
  });

  const mapEdges: MapEdge[] = [...edges.entries()].map(([id, edge]) => ({
    id,
    source: edge.source,
    target: edge.target,
    callCount: edge.calls,
    errorCount: edge.errors,
    errorRate: rate(edge.errors, edge.calls),
    perMinute: perMinute(edge.calls, windowMs),
    avgDurationMs: edge.durations > 0 ? edge.durationSum / edge.durations : null,
  }));

  return { nodes: mapNodes.sort((a, b) => a.id.localeCompare(b.id)), edges: mapEdges.sort((a, b) => b.callCount - a.callCount) };
}

// The newest `limit` spans of the window, joined in the worker, plus the exact service numbers.
// When the sample is full it covers only its own stretch of the window, so rates divide by that.
export async function computeServiceMap(deps: EngineDeps, workspaceId: string, timeframe: Timeframe, options: { limit?: number; datasets?: string[] } = {}): Promise<ServiceMap> {
  validateScope({ workspaceId, timeframe });
  const limit = Math.min(Math.max(Math.floor(options.limit ?? DEFAULT_MAP_SPANS), 100), MAX_MAP_SPANS);
  const runner = new QueryRunner(deps.lake, deps.wae, false);
  const [rows, services] = await Promise.all([
    runner.runLake(mapSpansSql({ workspaceId, timeframe, datasets: options.datasets }, limit)),
    listServices(deps, workspaceId, timeframe, { datasets: options.datasets }),
  ]);
  const spans = rows.map(toMapSpan).filter((span): span is MapSpan => span !== null);
  const truncated = rows.length >= limit;
  const oldest = spans.reduce((min, span) => Math.min(min, span.tsMs || min), timeframe.to);
  const sampleFrom = truncated ? Math.max(timeframe.from, oldest) : timeframe.from;
  const { nodes, edges } = buildServiceMap(spans, { from: sampleFrom, to: timeframe.to }, services.services);
  return { timeframe, nodes, edges, sample: { spans: spans.length, limit, truncated, from: sampleFrom, to: timeframe.to } };
}

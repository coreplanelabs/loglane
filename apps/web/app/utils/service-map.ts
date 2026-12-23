import { fileStamp } from "./chart-share";
import { rangeFromRouteQuery, rangeToRouteQuery } from "./dashboards";
import {
  ActivityIcon,
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  CircleXIcon,
  CpuIcon,
  DatabaseIcon,
  HashIcon,
  HeartPulseIcon,
  Layers01Icon,
  Timer02Icon,
  TriangleAlertIcon,
} from "./icons";
import {
  formatMs,
  formatPercent,
  formatRate,
  HEALTH_COLORS,
  HEALTH_LABELS,
  healthOf,
  type Health,
  type MapEdge,
  type MapNode,
  type NodeType,
  type ServiceMap,
} from "./services-types";
import { DEFAULT_RANGE, type TimeRange } from "./telemetry/query";

// ---------- URL state ----------

// Everything that decides what the map shows, so a copied link opens the same view.
// `focus` is the services the map is centred on: none for the whole map, or one or more whose neighbourhoods
// are drawn together.
export type MapUrlState = { focus: string[]; hops: 1 | 2; health: boolean; node: string | null; range: TimeRange };

const one = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

// The focus is written like a list filter, ids joined by commas (node ids hold none), so a link from before
// focus took several services (`?focus=service:api`) reads as a focus on that one. A repeated `focus` key, which
// the router hands over as an array, is read the same way.
export function parseMapFocus(value: unknown): string[] {
  const parts = (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === "string");
  return [
    ...new Set(
      parts
        .flatMap((item) => item.split(","))
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export const formatMapFocus = (focus: readonly string[]): string | undefined => (focus.length ? focus.join(",") : undefined);

export function parseMapUrlState(query: Record<string, unknown>, fallback: TimeRange = DEFAULT_RANGE): MapUrlState {
  return {
    focus: parseMapFocus(query.focus),
    hops: query.hops === "2" ? 2 : 1,
    health: query.health !== "0",
    node: one(query.node),
    range: rangeFromRouteQuery(query, fallback),
  };
}

// The defaults stay out of the query string; the range is always written, so a link pins it.
export function mapUrlStateToQuery(state: MapUrlState): Record<string, string> {
  return {
    ...rangeToRouteQuery(state.range),
    ...(state.focus.length ? { focus: state.focus.join(",") } : {}),
    ...(state.hops === 2 ? { hops: "2" } : {}),
    ...(state.health ? {} : { health: "0" }),
    ...(state.node ? { node: state.node } : {}),
  };
}

export function mapShareUrl(origin: string, path: string, state: MapUrlState): string {
  const search = new URLSearchParams(mapUrlStateToQuery(state)).toString();
  return `${origin}${path}${search ? `?${search}` : ""}`;
}

// ---------- export ----------

// A filesystem-safe UTC stamp: service-map-2026-12-07T09-30-00Z.json
export function mapExportFilename(extension: "json" | "png", at: Date = new Date()): string {
  return `service-map-${fileStamp(at)}.${extension}`;
}

export type MapExport = {
  version: 1;
  generatedAt: string;
  range: TimeRange;
  timeframe: { from: string; to: string };
  focus: { nodes: string[]; hops: 1 | 2 } | null;
  sample: ServiceMap["sample"] & { fromIso: string; toIso: string };
  nodes: MapNode[];
  edges: MapEdge[];
};

// What is on screen: the focused subgraph when a focus is set, with the window and the sample it came from.
export function buildMapExport(
  map: ServiceMap,
  graph: { nodes: MapNode[]; edges: MapEdge[] },
  state: Pick<MapUrlState, "focus" | "hops" | "range">,
  at: Date = new Date(),
): MapExport {
  const iso = (ms: number) => new Date(ms).toISOString();
  const focused = state.focus.filter((id) => graph.nodes.some((node) => node.id === id));
  return {
    version: 1,
    generatedAt: at.toISOString(),
    range: state.range,
    timeframe: { from: iso(map.timeframe.from), to: iso(map.timeframe.to) },
    focus: focused.length ? { nodes: focused, hops: state.hops } : null,
    sample: { ...map.sample, fromIso: iso(map.sample.from), toIso: iso(map.sample.to) },
    nodes: graph.nodes,
    edges: graph.edges,
  };
}

// ---------- drawing ----------

// One Lucide icon per node type, shared by the nodes and the legend.
export const MAP_NODE_ICONS: Record<NodeType, string> = {
  service: CpuIcon,
  database: DatabaseIcon,
  http: "i-lucide-globe",
  queue: Layers01Icon,
  rpc: "i-lucide-arrow-left-right",
};

// Line weight follows call volume on a log scale, so one hot edge does not flatten the rest.
export function edgeWeight(callCount: number, maxCount: number): { width: number; opacity: number } {
  if (maxCount <= 1 || callCount <= 1) return { width: 1, opacity: 0.55 };
  const t = Math.min(1, Math.log(callCount) / Math.log(maxCount));
  return { width: Math.round((1 + t * 1.75) * 100) / 100, opacity: Math.round((0.55 + t * 0.45) * 100) / 100 };
}

// An edge is only tinted when its errors cross the degraded line; below that it stays neutral.
export function edgeHealth(edge: Pick<MapEdge, "errorCount" | "errorRate">): Health {
  return edge.errorCount > 0 ? healthOf(edge.errorRate) : "healthy";
}

// The node and every path through it: its callers, their callers and so on upstream, and its callees and
// theirs downstream; what stays lit when it is hovered or selected. A service that only shares a callee
// with it (another caller of the same database) is not on its path and stays dim.
export function neighbourhood(id: string | null, edges: Array<Pick<MapEdge, "source" | "target"> & { id?: string }>): { nodes: Set<string>; edges: Set<string> } | null {
  if (!id) return null;
  const nodes = new Set([id]);
  const lit = new Set<string>();
  const walk = (from: "source" | "target", to: "source" | "target") => {
    const seen = new Set([id]);
    const queue = [id];
    while (queue.length) {
      const current = queue.shift() as string;
      for (const edge of edges) {
        if (edge[from] !== current) continue;
        lit.add(edge.id ?? `${edge.source}->${edge.target}`);
        const next = edge[to];
        nodes.add(next);
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
  };
  walk("source", "target");
  walk("target", "source");
  return { nodes, edges: lit };
}

// Where an edge's label goes when it shows. Around an active node each label sits at the far end, by
// the neighbour, so labels of one node's edges land on different rows and columns and cannot collide.
export function edgeLabelAnchor(edge: Pick<MapEdge, "source" | "target" | "id">, active: string | null, hoveredEdge: string | null): "source" | "target" | null {
  if (active && edge.source === active) return "target";
  if (active && edge.target === active) return "source";
  if (!active && hoveredEdge === edge.id) return "target";
  return null;
}

export function edgeLabel(edge: Pick<MapEdge, "callCount" | "errorCount" | "errorRate">): string {
  const calls = `${edge.callCount.toLocaleString("en-US")} ${edge.callCount === 1 ? "call" : "calls"}`;
  return edge.errorCount ? `${calls} · ${formatPercent(edge.errorRate)} err` : calls;
}

// ---------- a node's numbers ----------

export type MapNodeMetric = {
  key: "health" | "requests" | "throughput" | "errors" | "errorRate" | "p90" | "callers" | "callees";
  label: string;
  icon: string;
  value: string;
  // Set when the value is drawn in a health colour (only past the healthy line, and only with health colouring on).
  color?: string;
  // The health dot drawn before the value.
  dot?: string;
  // Text values (health) are not set in monospace.
  mono: boolean;
};

const count = (value: number) => Math.round(value).toLocaleString("en-US");

// Every number the map knows about a node, in one list, so the hover card and the side panel show the same
// rows with the same icons. Callers and callees count distinct neighbours in the sampled edges.
export function mapNodeMetrics(node: MapNode, edges: readonly Pick<MapEdge, "source" | "target">[], colorByHealth = true): MapNodeMetric[] {
  const tint = colorByHealth && node.health !== "healthy" ? HEALTH_COLORS[node.health] : undefined;
  const callers = new Set(edges.filter((edge) => edge.target === node.id).map((edge) => edge.source)).size;
  const callees = new Set(edges.filter((edge) => edge.source === node.id).map((edge) => edge.target)).size;
  return [
    { key: "health", label: "Health", icon: HeartPulseIcon, value: HEALTH_LABELS[node.health], color: tint, dot: HEALTH_COLORS[node.health], mono: false },
    { key: "requests", label: "Requests", icon: HashIcon, value: count(node.requests), mono: true },
    { key: "throughput", label: "RPS", icon: ActivityIcon, value: formatRate(node.perMinute), mono: true },
    { key: "errors", label: "Errors", icon: CircleXIcon, value: count(node.errors), color: tint, mono: true },
    { key: "errorRate", label: "Error rate", icon: TriangleAlertIcon, value: formatPercent(node.errorRate), color: tint, mono: true },
    { key: "p90", label: "p90 duration", icon: Timer02Icon, value: formatMs(node.p90Ms ?? node.avgDurationMs), mono: true },
    { key: "callers", label: "Callers", icon: ArrowDownLeftIcon, value: count(callers), mono: true },
    { key: "callees", label: "Callees", icon: ArrowUpRightIcon, value: count(callees), mono: true },
  ];
}

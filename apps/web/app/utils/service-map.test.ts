import { describe, expect, test } from "bun:test";
import {
  buildMapExport,
  edgeHealth,
  edgeLabel,
  edgeLabelAnchor,
  edgeWeight,
  formatMapFocus,
  mapExportFilename,
  mapNodeMetrics,
  mapShareUrl,
  mapUrlStateToQuery,
  neighbourhood,
  parseMapUrlState,
} from "./service-map";
import type { MapEdge, MapNode, ServiceMap } from "./services-types";

const node = (id: string): MapNode => ({ id, type: "service", name: id, system: null, requests: 10, errors: 0, perMinute: 1, errorRate: 0, avgDurationMs: 5, health: "healthy" });
const edge = (source: string, target: string, callCount = 10, errorCount = 0): MapEdge => ({
  id: `${source}->${target}`,
  source,
  target,
  callCount,
  errorCount,
  errorRate: callCount ? errorCount / callCount : 0,
  perMinute: 1,
  avgDurationMs: 1,
});

describe("map URL state", () => {
  test("parses defaults from an empty query", () => {
    expect(parseMapUrlState({})).toEqual({ focus: [], hops: 1, health: true, node: null, range: { kind: "relative", ms: 3_600_000 } });
  });

  test("round-trips focus, hops, health, node and range", () => {
    const state = parseMapUrlState({ focus: "service:api,service:web", hops: "2", health: "0", node: "database:pg", from: "1000", to: "5000" });
    expect(state).toEqual({ focus: ["service:api", "service:web"], hops: 2, health: false, node: "database:pg", range: { kind: "absolute", from: 1000, to: 5000 } });
    expect(parseMapUrlState(mapUrlStateToQuery(state))).toEqual(state);
  });

  test("keeps defaults out of the query but always pins the range", () => {
    expect(mapUrlStateToQuery(parseMapUrlState({}))).toEqual({ last: "3600000" });
  });

  test("ignores junk values", () => {
    const state = parseMapUrlState({ focus: [3], hops: "7", health: "yes", node: "" });
    expect(state).toMatchObject({ focus: [], hops: 1, health: true, node: null });
  });

  test("reads an old single-service focus link, a list, and a repeated key", () => {
    expect(parseMapUrlState({ focus: "service:api" }).focus).toEqual(["service:api"]);
    expect(parseMapUrlState({ focus: "service:a, service:b,,service:a" }).focus).toEqual(["service:a", "service:b"]);
    expect(parseMapUrlState({ focus: ["service:a", "service:b,service:c"] }).focus).toEqual(["service:a", "service:b", "service:c"]);
    expect(formatMapFocus([])).toBeUndefined();
    expect(formatMapFocus(["service:a", "service:b"])).toBe("service:a,service:b");
  });

  test("builds a share URL with encoded values", () => {
    const url = mapShareUrl("https://x.dev", "/service-map", parseMapUrlState({ focus: "service:a b", last: "900000" }));
    expect(url).toBe("https://x.dev/service-map?last=900000&focus=service%3Aa+b");
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({ last: "900000", focus: "service:a b" });
  });
});

describe("map export", () => {
  test("names files with a filesystem-safe UTC stamp", () => {
    const at = new Date(Date.UTC(2026, 11, 7, 9, 30, 5, 123));
    expect(mapExportFilename("json", at)).toBe("service-map-2026-12-07T09-30-05Z.json");
    expect(mapExportFilename("png", at)).toBe("service-map-2026-12-07T09-30-05Z.png");
  });

  test("carries the graph, range and sample", () => {
    const map: ServiceMap = {
      timeframe: { from: 0, to: 3_600_000 },
      nodes: [node("a"), node("b"), node("c")],
      edges: [edge("a", "b"), edge("b", "c")],
      sample: { spans: 120, limit: 20_000, truncated: false, from: 0, to: 3_600_000 },
    };
    const graph = { nodes: [node("a"), node("b")], edges: [edge("a", "b")] };
    const at = new Date(Date.UTC(2026, 0, 1));
    const out = buildMapExport(map, graph, { focus: ["a", "gone"], hops: 1, range: { kind: "relative", ms: 3_600_000 } }, at);
    expect(out.version).toBe(1);
    expect(out.generatedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(out.timeframe).toEqual({ from: "1970-01-01T00:00:00.000Z", to: "1970-01-01T01:00:00.000Z" });
    expect(out.focus).toEqual({ nodes: ["a"], hops: 1 });
    expect(out.sample).toMatchObject({ spans: 120, truncated: false, fromIso: "1970-01-01T00:00:00.000Z" });
    expect(out.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(out.edges).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });

  test("drops a focus that is not on the map", () => {
    const map: ServiceMap = { timeframe: { from: 0, to: 1 }, nodes: [], edges: [], sample: { spans: 0, limit: 1, truncated: false, from: 0, to: 1 } };
    expect(buildMapExport(map, { nodes: [], edges: [] }, { focus: ["gone"], hops: 2, range: { kind: "relative", ms: 1 } }).focus).toBeNull();
  });
});

describe("map drawing", () => {
  test("weights edges by call volume on a log scale", () => {
    expect(edgeWeight(1, 1000)).toEqual({ width: 1, opacity: 0.55 });
    expect(edgeWeight(1000, 1000)).toEqual({ width: 2.75, opacity: 1 });
    const mid = edgeWeight(31, 1000);
    expect(mid.width).toBeGreaterThan(1);
    expect(mid.width).toBeLessThan(2.75);
  });

  test("tints only edges with errors past the degraded line", () => {
    expect(edgeHealth(edge("a", "b", 1000, 0))).toBe("healthy");
    expect(edgeHealth(edge("a", "b", 1000, 5))).toBe("healthy");
    expect(edgeHealth(edge("a", "b", 100, 3))).toBe("degraded");
    expect(edgeHealth(edge("a", "b", 100, 30))).toBe("error");
  });

  test("follows every path through a node, upstream and downstream, but not its siblings", () => {
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "d"), edge("x", "c"), edge("d", "b")];
    expect(neighbourhood(null, edges)).toBeNull();
    const lit = neighbourhood("b", [edge("a", "b"), edge("b", "c"), edge("c", "d"), edge("x", "c")]);
    expect([...(lit?.nodes ?? [])].sort()).toEqual(["a", "b", "c", "d"]);
    expect(lit?.edges.has(edge("x", "c").id)).toBe(false);
    expect(lit?.edges.has(edge("c", "d").id)).toBe(true);
    // A cycle ends the walk instead of looping.
    expect([...(neighbourhood("a", edges)?.nodes ?? [])].sort()).toEqual(["a", "b", "c", "d"]);
  });

  test("anchors labels at the far end of an active node's edges", () => {
    const ab = edge("a", "b");
    expect(edgeLabelAnchor(ab, "a", null)).toBe("target");
    expect(edgeLabelAnchor(ab, "b", null)).toBe("source");
    expect(edgeLabelAnchor(ab, "c", ab.id)).toBeNull();
    expect(edgeLabelAnchor(ab, null, ab.id)).toBe("target");
    expect(edgeLabelAnchor(ab, null, null)).toBeNull();
  });

  test("labels calls and errors", () => {
    expect(edgeLabel(edge("a", "b", 2468, 0))).toBe("2,468 calls");
    expect(edgeLabel(edge("a", "b", 1, 0))).toBe("1 call");
    expect(edgeLabel(edge("a", "b", 200, 7))).toBe("200 calls · 3.5% err");
  });
});

describe("node metrics", () => {
  test("lists every number with an icon, counting distinct callers and callees", () => {
    const n: MapNode = { ...node("b"), requests: 1200, errors: 120, errorRate: 0.1, health: "error" };
    const rows = mapNodeMetrics(n, [edge("a", "b"), edge("a", "b"), edge("c", "b"), edge("b", "d")]);
    expect(rows.map((row) => row.key)).toEqual(["health", "requests", "throughput", "errors", "errorRate", "p90", "callers", "callees"]);
    expect(rows.every((row) => row.icon.startsWith("i-lucide-"))).toBe(true);
    const value = (key: string) => rows.find((row) => row.key === key)?.value;
    expect(value("requests")).toBe("1,200");
    expect(value("callers")).toBe("2");
    expect(value("callees")).toBe("1");
    expect(rows.find((row) => row.key === "errorRate")?.color).toBe("var(--ui-error)");
  });

  test("leaves values untinted without health colouring", () => {
    const n: MapNode = { ...node("b"), errorRate: 0.5, health: "error" };
    expect(mapNodeMetrics(n, [], false).some((row) => row.color)).toBe(false);
  });
});

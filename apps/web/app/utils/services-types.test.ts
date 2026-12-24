import { describe, expect, test } from "bun:test";
import {
  aggregationsFor,
  breakdownQuery,
  focusGraph,
  formatMs,
  formatPercent,
  formatRate,
  healthOf,
  layoutMap,
  type MapEdge,
  type MapNode,
  mergeTraffic,
  metricExplorerQuery,
  serviceQuery,
} from "./services-types";
import { buildQueryRequest, canShowOnDashboard, decodeExplorerQuery, encodeExplorerQuery } from "./telemetry/query";

const range = { kind: "relative" as const, ms: 3_600_000 };
const node = (id: string): MapNode => ({ id, type: "service", name: id, system: null, requests: 0, errors: 0, perMinute: 0, errorRate: 0, avgDurationMs: null, health: "healthy" });
const edge = (source: string, target: string): MapEdge => ({
  id: `${source}->${target}`,
  source,
  target,
  callCount: 1,
  errorCount: 0,
  errorRate: 0,
  perMinute: 1,
  avgDurationMs: 1,
});

describe("Explorer links", () => {
  test("a service's p95 survives the URL and asks the API for entry spans of that service", () => {
    const query = decodeExplorerQuery(encodeExplorerQuery(serviceQuery("api", "entry", "p95", range)));
    const request = buildQueryRequest(query, { now: 10_000_000 });
    expect(request.parameters?.calculations).toEqual([{ operator: "p95", key: "$metadata.duration", keyType: "number" }]);
    expect(request.parameters?.filters).toEqual([
      { key: "$metadata.type", type: "string", operation: "eq", value: "span" },
      { key: "$metadata.service", type: "string", operation: "eq", value: "api" },
      { key: "$span.kind", type: "string", operation: "in", value: "server,consumer" },
    ]);
  });

  test("errors add the error filter; a service measured on all spans drops the kind filter", () => {
    const query = serviceQuery("worker", "all", "errors", range);
    expect(query.filters.map((filter) => filter.key)).toEqual(["$metadata.type", "$metadata.service", "$metadata.level"]);
  });

  test("a breakdown groups by its keys, and one row filters to its values", () => {
    const keys = [
      { column: "method", key: "$span.method" },
      { column: "route", key: "$span.route" },
    ];
    expect(breakdownQuery("api", "endpoints", keys, "requests", range).groupBys.map((g) => g.value)).toEqual(["$span.method", "$span.route"]);
    const row = { groups: { method: "GET", route: null }, requests: 1, errors: 0, errorRate: 0, perMinute: 1, p50: 1, p90: 1, p95: 1, p99: 1, avg: 1 };
    const one = breakdownQuery("api", "endpoints", keys, "p99", range, row);
    expect(one.groupBys).toEqual([]);
    expect(one.filters.slice(-2)).toEqual([
      { key: "$span.method", type: "string", operation: "eq", value: "GET" },
      { key: "$span.route", type: "string", operation: "is_null" },
    ]);
  });

  test("a metric chart is a dashboard-ready calculations query", () => {
    const query = metricExplorerQuery("queue.depth", "value", "max", range, { groupBy: { type: "string", value: "queue" } });
    expect(canShowOnDashboard(query)).toBe(true);
    expect(query.filters[0]).toEqual({ key: "$metadata.metricName", type: "string", operation: "eq", value: "queue.depth" });
    expect(query.calculations).toEqual([{ operator: "max", key: "value", keyType: "number" }]);
  });
});

test("aggregations follow the metric type", () => {
  expect(aggregationsFor({ type: "sum", monotonic: true })[0]).toBe("rate");
  expect(aggregationsFor({ type: "sum", monotonic: false })).not.toContain("rate");
  expect(aggregationsFor({ type: "histogram", monotonic: null })[0]).toBe("percentiles");
  expect(aggregationsFor({ type: "exponential_histogram", monotonic: null })).not.toContain("percentiles");
  expect(aggregationsFor({ type: "gauge", monotonic: null })).toEqual(["avg", "sum", "min", "max", "count"]);
});

test("formatting", () => {
  expect(formatPercent(0.0123)).toBe("1.2%");
  expect(formatPercent(0)).toBe("0%");
  expect(formatRate(74_064)).toBe("1,234 rps");
  expect(formatRate(300)).toBe("5.0 rps");
  expect(formatRate(3)).toBe("0.05 rps");
  expect(formatRate(0.05)).toBe("<0.001 rps");
  expect(formatRate(0)).toBe("0 rps");
  expect(formatMs(1500)).toBe("1.50s");
  expect(formatMs(null)).toBe("–");
  expect(healthOf(0.02)).toBe("degraded");
});

describe("service map layout", () => {
  test("callers sit left of what they call, and cycles still lay out", () => {
    const nodes = ["web", "api", "db", "lonely"].map(node);
    const edges = [edge("web", "api"), edge("api", "db"), edge("db", "api")];
    const layout = layoutMap(nodes, edges);
    const x = (id: string) => layout.get(id)?.x ?? -1;
    expect(x("web")).toBeLessThan(x("api"));
    expect(x("api")).toBeLessThan(x("db"));
    expect(layout.size).toBe(4);
  });

  test("focus keeps the nodes within the hops, either direction", () => {
    const nodes = ["a", "b", "c", "d"].map(node);
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "d")];
    expect(focusGraph(nodes, edges, "b", 1).nodes.map((n) => n.id)).toEqual(["a", "b", "c"]);
    expect(focusGraph(nodes, edges, "b", 2).nodes.map((n) => n.id)).toEqual(["a", "b", "c", "d"]);
    expect(focusGraph(nodes, edges, null, 1).nodes).toHaveLength(4);
    expect(focusGraph(nodes, edges, [], 1).nodes).toHaveLength(4);
    expect(focusGraph(nodes, edges, ["gone"], 1).nodes).toHaveLength(4);
  });

  test("several foci keep the union of their neighbourhoods", () => {
    const nodes = ["a", "b", "c", "d", "e", "f"].map(node);
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "d"), edge("d", "e"), edge("e", "f")];
    expect(focusGraph(nodes, edges, ["a", "f"], 1).nodes.map((n) => n.id)).toEqual(["a", "b", "e", "f"]);
    expect(focusGraph(nodes, edges, ["a", "f"], 1).edges.map((e) => e.id)).toEqual(["a->b", "e->f"]);
    expect(focusGraph(nodes, edges, ["a", "gone"], 1).nodes.map((n) => n.id)).toEqual(["a", "b"]);
  });
});

test("a small chart's traffic is added together, not sampled, so no error is lost", () => {
  const point = (requests: number, errors: number) => ({ time: 0, requests, errors, p90: null });
  const points = [point(1, 0), point(2, 1), point(3, 0), point(4, 0), point(5, 2)];
  expect(mergeTraffic(points, 3)).toEqual([
    { requests: 3, errors: 1 },
    { requests: 7, errors: 0 },
    { requests: 5, errors: 2 },
  ]);
  expect(mergeTraffic(points, 30)).toHaveLength(5);
  expect(mergeTraffic([], 30)).toEqual([]);
});

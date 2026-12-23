import { describe, expect, test } from "bun:test";
import { buildServiceMap, healthOf, isServiceCall, type MapSpan, toMapSpan } from "./map";
import type { ServiceSummary } from "./services";

const window = { from: 0, to: 60_000 };

function span(overrides: Partial<MapSpan> & Pick<MapSpan, "spanId" | "service">): MapSpan {
  return {
    traceId: "t1",
    parentSpanId: null,
    kind: "internal",
    kindAttr: null,
    durationMs: 10,
    error: false,
    targetType: null,
    target: null,
    system: null,
    tsMs: 1,
    language: null,
    ...overrides,
  };
}

describe("buildServiceMap", () => {
  test("a client span's child in another service makes a service edge, timed by the client span", () => {
    const spans = [
      span({ spanId: "a", service: "web", kind: "server" }),
      span({ spanId: "b", service: "web", parentSpanId: "a", kind: "client", durationMs: 30, targetType: "http", target: "api.internal" }),
      span({ spanId: "c", service: "api", parentSpanId: "b", kind: "server", durationMs: 25 }),
    ];
    const { nodes, edges } = buildServiceMap(spans, window);
    expect(edges).toEqual([
      { id: "service:web->service:api", source: "service:web", target: "service:api", callCount: 1, errorCount: 0, errorRate: 0, perMinute: 1, avgDurationMs: 30 },
    ]);
    // The HTTP client span reached a known service, so no external host node.
    expect(nodes.map((node) => node.id)).toEqual(["service:api", "service:web"]);
  });

  test("matches parents within the trace only", () => {
    const spans = [span({ spanId: "a", service: "web", traceId: "t1" }), span({ spanId: "c", service: "api", traceId: "t2", parentSpanId: "a" })];
    expect(buildServiceMap(spans, window).edges).toEqual([]);
  });

  test("without written kinds any parent in another service counts; with them only client to server", () => {
    const parent = span({ spanId: "a", service: "web" });
    const child = span({ spanId: "b", service: "api", parentSpanId: "a" });
    expect(isServiceCall(parent, child)).toBe(true);
    expect(isServiceCall({ ...parent, kindAttr: "internal" }, { ...child, kindAttr: "server" })).toBe(false);
    expect(isServiceCall({ ...parent, kindAttr: "producer" }, { ...child, kindAttr: "consumer" })).toBe(true);
    expect(isServiceCall(parent, { ...child, service: "web" })).toBe(false);
  });

  test("client spans that name a database, queue or host become external nodes with call stats", () => {
    const spans = [
      span({ spanId: "a", service: "api", kind: "server" }),
      span({ spanId: "b", service: "api", parentSpanId: "a", kind: "client", targetType: "database", target: "orders", system: "postgresql", durationMs: 4 }),
      span({ spanId: "c", service: "api", parentSpanId: "a", kind: "client", targetType: "database", target: "orders", system: "postgresql", durationMs: 8, error: true }),
      span({ spanId: "d", service: "api", parentSpanId: "a", kind: "producer", targetType: "queue", target: "emails", system: "kafka" }),
      span({ spanId: "e", service: "api", parentSpanId: "a", kind: "internal", targetType: "http", target: "ignored" }),
    ];
    const { nodes, edges } = buildServiceMap(spans, window);
    const database = nodes.find((node) => node.id === "database:orders");
    expect(database).toMatchObject({ type: "database", system: "postgresql", requests: 2, errors: 1, errorRate: 0.5, avgDurationMs: 6, health: "error" });
    expect(nodes.some((node) => node.id === "queue:emails")).toBe(true);
    expect(nodes.some((node) => node.name === "ignored")).toBe(false);
    expect(edges.find((edge) => edge.target === "database:orders")).toMatchObject({ source: "service:api", callCount: 2, errorCount: 1 });
  });

  test("service nodes take the exact services numbers when there are some", () => {
    const summary: ServiceSummary = {
      service: "api",
      basis: "entry",
      requests: 1000,
      errors: 20,
      errorRate: 0.02,
      perMinute: 1000,
      p50: 1,
      p90: 1,
      p95: 2,
      p99: 3,
      avg: 1.5,
      lastSeenAt: 1,
      series: [
        { time: 0, requests: 400, errors: 5, p90: 1 },
        { time: 30_000, requests: 600, errors: 15, p90: 1 },
      ],
    };
    const { nodes } = buildServiceMap([], window, [summary]);
    expect(nodes).toEqual([
      {
        id: "service:api",
        type: "service",
        name: "api",
        system: null,
        requests: 1000,
        errors: 20,
        perMinute: 1000,
        errorRate: 0.02,
        avgDurationMs: 1.5,
        p90Ms: 1,
        health: "degraded",
        language: null,
        series: [400, 600],
      },
    ]);
  });

  test("a service takes the language most of its spans name, and an outside host its sampled calls over the window", () => {
    const spans = [
      span({ spanId: "a", service: "web", kind: "server", language: "nodejs", tsMs: 1_000 }),
      span({ spanId: "b", service: "web", parentSpanId: "a", kind: "client", language: "nodejs", targetType: "database", target: "orders", system: "postgresql", tsMs: 2_000 }),
      span({ spanId: "c", service: "web", parentSpanId: "a", kind: "client", language: "python", targetType: "database", target: "orders", system: "postgresql", tsMs: 59_000 }),
    ];
    const { nodes } = buildServiceMap(spans, window);
    const web = nodes.find((node) => node.id === "service:web");
    const database = nodes.find((node) => node.id === "database:orders");
    expect(web?.language).toBe("nodejs");
    expect(database?.language).toBeNull();
    expect(database?.series).toHaveLength(24);
    expect(database?.series[0]).toBe(1);
    expect(database?.series[23]).toBe(1);
  });

  test("an outside host's p90 comes from the sampled call durations", () => {
    const spans = Array.from({ length: 10 }, (_, index) =>
      span({ spanId: `s${index}`, service: "web", kind: "client", targetType: "http", target: "api.stripe.com", durationMs: (index + 1) * 10 }),
    );
    const { nodes } = buildServiceMap(spans, window);
    expect(nodes.find((node) => node.id === "http:api.stripe.com")?.p90Ms).toBe(90);
  });
});

test("health: healthy to 1%, degraded to 5%, error above", () => {
  expect(healthOf(0.01)).toBe("healthy");
  expect(healthOf(0.011)).toBe("degraded");
  expect(healthOf(0.05)).toBe("degraded");
  expect(healthOf(0.051)).toBe("error");
});

test("lake rows become spans, and rows without ids are dropped", () => {
  expect(toMapSpan({ traceId: "t", spanId: "s", service: "api", kind: "server", kindAttr: null, err: 1, durationMs: "12.5", tsMs: 5 })).toMatchObject({
    error: true,
    durationMs: 12.5,
    parentSpanId: null,
  });
  expect(toMapSpan({ traceId: "t", service: "api" })).toBeNull();
});

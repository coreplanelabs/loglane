import { expect, mock, test } from "bun:test";
import type { Entry } from "@loglane/telemetry/models";
import { FAST_PATH_ABSENT_VALUE, FAST_PATH_BLOBS, FAST_PATH_DOUBLES, TelemetryFastPath } from "./fast-path";
import { entryToLakeRow, type TelemetryLakeRow } from "./lake";

const WS = "ws_00000000000000000000000000000001";

function span(fields: Partial<Entry> = {}): TelemetryLakeRow {
  const entry = { _timestamp: 1_764_700_000_000, _type: "span", _service: "cart", _durationMs: 10, _source: {}, ...fields } as Entry;
  return entryToLakeRow({ workspaceId: WS, entry, dataset: "test" });
}

function dataset() {
  const writeDataPoint = mock((_point: AnalyticsEngineDataPoint) => {});
  return { writeDataPoint, points: () => writeDataPoint.mock.calls.map(([point]) => point) };
}

const blob = (point: AnalyticsEngineDataPoint | undefined, name: (typeof FAST_PATH_BLOBS)[number]) => point?.blobs?.[FAST_PATH_BLOBS.indexOf(name)];
const double = (point: AnalyticsEngineDataPoint | undefined, name: (typeof FAST_PATH_DOUBLES)[number]) => point?.doubles?.[FAST_PATH_DOUBLES.indexOf(name)];

test("a request under the budget writes one point per entry, indexed by workspace with the dataset in blob1", () => {
  const target = dataset();
  const fastPath = new TelemetryFastPath(target, 10);
  fastPath.add(WS, "checkout", [span(), span({ _error: "boom" })]);

  expect(fastPath.flush()).toEqual({ received: 2, written: 2 });
  const [first, second] = target.points();
  expect(first?.indexes).toEqual([WS]);
  expect(blob(first, "dataset")).toBe("checkout");
  expect(blob(first, "service")).toBe("cart");
  expect(double(first, "durationMs")).toBe(10);
  expect(double(first, "weight")).toBe(1);
  expect(double(second, "isError")).toBe(1);
});

test("a request over the budget keeps every rare error and weights the sampled points to the true total", () => {
  const target = dataset();
  const fastPath = new TelemetryFastPath(target, 50);
  fastPath.add(WS, "otel", [...Array.from({ length: 1000 }, () => span()), span({ _error: "a" }), span({ _error: "b" }), span({ _error: "c" })]);

  const { received, written } = fastPath.flush();
  const points = target.points();
  expect(received).toBe(1003);
  expect(written).toBeLessThanOrEqual(50);
  expect(points.filter((point) => double(point, "isError") === 1)).toHaveLength(3);
  expect(points.reduce((total, point) => total + (double(point, "weight") ?? 0), 0)).toBeCloseTo(1003);
});

test("a receptor without the dataset binding writes nothing", () => {
  const fastPath = new TelemetryFastPath(undefined);
  fastPath.add(WS, "otel", [span()]);
  expect(fastPath.flush()).toEqual({ received: 1, written: 0 });
});

test("a point holds the lake row's text and the span keys the services views use", () => {
  const target = dataset();
  const fastPath = new TelemetryFastPath(target, 10);
  fastPath.add(WS, "checkout", [
    span({
      _message: "card declined",
      _error: "CardDeclinedError",
      _path: "/cart",
      _spanName: "GET /cart/:id",
      _parentSpanId: "p1",
      _traceDurationMs: 40,
      _source: { "http.route": "/cart/:id", "http.request.method": "GET" },
    } as Partial<Entry>),
    span({ _parentSpanId: "p2", _source: { "db.system": "postgresql", "db.name": "shop" } } as Partial<Entry>),
    span({ _type: "metric", _metricName: "queue.depth", _source: { value: -3 } } as Partial<Entry>),
  ]);
  fastPath.flush();

  const [request, query, metric] = target.points();
  expect(blob(request, "message")).toBe("card declined");
  expect(blob(request, "error")).toBe("CardDeclinedError");
  expect(blob(request, "path")).toBe("/cart");
  expect(blob(request, "spanName")).toBe("GET /cart/:id");
  expect(blob(request, "kind")).toBe("server");
  expect(blob(request, "route")).toBe("/cart/:id");
  expect(blob(request, "spanMethod")).toBe("GET");
  expect(double(request, "traceDurationMs")).toBe(40);
  expect(double(request, "metricValue")).toBe(FAST_PATH_ABSENT_VALUE);
  expect(double(request, "isError")).toBe(1);
  expect(blob(query, "kind")).toBe("client");
  expect([blob(query, "targetType"), blob(query, "target"), blob(query, "system")]).toEqual(["database", "shop", "postgresql"]);
  expect(double(metric, "metricValue")).toBe(-3);
});

test("the largest event's blobs fit Analytics Engine's 16 KB per point", () => {
  const target = dataset();
  const fastPath = new TelemetryFastPath(target, 10);
  const wide = "\u{1F600}".repeat(5000);
  const attrs = Object.fromEntries(["http.route", "http.request.method", "db.system", "db.namespace", "server.address", "kind"].map((name) => [name, wide]));
  fastPath.add(WS, "d".repeat(64), [
    span({
      _type: wide,
      _service: wide,
      _logLevel: wide,
      _message: wide,
      _error: wide,
      _spanName: wide,
      _traceId: wide,
      _spanId: wide,
      _parentSpanId: wide,
      _metricName: wide,
      _method: wide,
      _path: wide,
      _fingerprint: wide,
      _source: attrs,
    } as Partial<Entry>),
  ]);
  fastPath.flush();
  const [point] = target.points();
  const bytes = (point?.blobs ?? []).reduce((total, value) => total + new TextEncoder().encode(String(value)).length, 0);
  expect(bytes).toBeLessThanOrEqual(16 * 1024);
});

test("sampling keeps every service and operation of a large export", () => {
  const target = dataset();
  const fastPath = new TelemetryFastPath(target, 50);
  fastPath.add(WS, "otel", [...Array.from({ length: 2000 }, () => span({ _spanName: "busy" } as Partial<Entry>)), span({ _service: "rare", _spanName: "once" } as Partial<Entry>)]);
  fastPath.flush();
  const points = target.points();
  expect(points.some((point) => blob(point, "service") === "rare")).toBe(true);
  expect(points.reduce((total, point) => total + (double(point, "weight") ?? 0), 0)).toBeCloseTo(2001);
});

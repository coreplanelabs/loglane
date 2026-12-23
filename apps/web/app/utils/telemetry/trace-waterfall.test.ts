import { expect, test } from "bun:test";
import type { TelemetryEvent } from "./results";
import { MAX_RANGE_MS } from "./query";
import { axisTicks, buildWaterfall, fullTraceWindow, selfTimes, traceLookupWindow, visibleSpans, widenTraceWindow } from "./trace-waterfall";

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);

function span(spanId: string, startOffset: number, endOffset: number, meta: Partial<TelemetryEvent["$metadata"]> = {}): TelemetryEvent {
  return {
    $metadata: { id: spanId, type: "span", spanId, startTime: T0 + startOffset, endTime: T0 + endOffset, ...meta },
    dataset: "otel",
    timestamp: T0 + startOffset,
    source: {},
  };
}

test("orders each span after its parent, siblings by start, and places bars as a share of the trace", () => {
  const waterfall = buildWaterfall([
    span("db", 300, 600, { parentSpanId: "root", spanName: "SELECT orders" }),
    span("root", 0, 1000, { spanName: "POST /checkout", service: "api" }),
    span("auth", 100, 200, { parentSpanId: "root", spanName: "auth" }),
    span("pool", 350, 400, { parentSpanId: "db", spanName: "pool.acquire" }),
  ]);

  expect(waterfall.durationMs).toBe(1000);
  expect(waterfall.spans.map((row) => [row.id, row.depth])).toEqual([
    ["root", 0],
    ["auth", 1],
    ["db", 1],
    ["pool", 2],
  ]);
  const [root, , db] = waterfall.spans;
  expect(root).toMatchObject({ childCount: 3, offsetPercent: 0, widthPercent: 100 });
  expect(root?.identity).toMatchObject({ prefix: "POST", name: "/checkout" });
  expect(db).toMatchObject({ offsetPercent: 30, widthPercent: 30, ancestors: ["root"], childCount: 1 });
});

test("counts as self time only the parts of a span that no direct child covers", () => {
  const waterfall = buildWaterfall([
    span("root", 0, 1000),
    span("a", 100, 400, { parentSpanId: "root" }),
    span("b", 300, 600, { parentSpanId: "root" }),
    span("nested", 150, 250, { parentSpanId: "a" }),
  ]);
  const self = selfTimes(waterfall);

  expect(self.get("root")).toEqual({
    ms: 500,
    segments: [
      { left: 0, width: 10 },
      { left: 60, width: 40 },
    ],
  });
  expect(self.get("a")?.ms).toBe(200);
  expect(self.get("nested")).toEqual({ ms: 100, segments: [{ left: 15, width: 10 }] });
});

test("keeps a span whose parent never arrived as a tree of its own", () => {
  const waterfall = buildWaterfall([span("root", 0, 100), span("orphan", 50, 80, { parentSpanId: "missing" })]);
  expect(waterfall.spans.map((row) => [row.id, row.depth])).toEqual([
    ["root", 0],
    ["orphan", 0],
  ]);
});

test("marks failed spans and attaches each log to its span", () => {
  const log: TelemetryEvent = { $metadata: { id: "log-1", type: "log", spanId: "pay", message: "card declined" }, dataset: "otel", timestamp: T0 + 20, source: {} };
  const waterfall = buildWaterfall([span("root", 0, 100), span("pay", 10, 60, { parentSpanId: "root", error: "Payment declined" }), log]);
  const pay = waterfall.spans.find((row) => row.id === "pay");
  expect(pay?.error).toBe("Payment declined");
  expect(pay?.logs.map((entry) => entry.$metadata.id)).toEqual(["log-1"]);
  expect(waterfall.spans.find((row) => row.id === "root")?.error).toBeNull();
});

test("hides the descendants of a collapsed span", () => {
  const waterfall = buildWaterfall([
    span("root", 0, 100),
    span("a", 0, 50, { parentSpanId: "root" }),
    span("b", 10, 20, { parentSpanId: "a" }),
    span("c", 60, 90, { parentSpanId: "root" }),
  ]);
  expect(visibleSpans(waterfall.spans, new Set(["a"])).map((row) => row.id)).toEqual(["root", "a", "c"]);
});

test("reads a small window around a linked start, and the longest range without one", () => {
  const now = T0 + 3_600_000;
  expect(traceLookupWindow(T0, now)).toEqual({ from: T0 - 600_000, to: T0 + 600_000 });
  expect(traceLookupWindow(now - 60_000, now)).toEqual({ from: now - 660_000, to: now });
  expect(traceLookupWindow(null, now)).toEqual({ from: now - MAX_RANGE_MS, to: now });
  expect(traceLookupWindow(Number.NaN, now)).toEqual({ from: now - MAX_RANGE_MS, to: now });
});

test("keeps a sub-millisecond duration when the timestamps are whole milliseconds", () => {
  const waterfall = buildWaterfall([span("root", 0, 2, { duration: 1.6 }), span("child", 1, 1, { parentSpanId: "root", duration: 0.2 }), span("leaf", 0, 0, { duration: 0.2 })]);
  const self = selfTimes(waterfall);
  const byId = new Map(waterfall.spans.map((row) => [row.id, row]));

  expect(byId.get("leaf")?.durationMs).toBeCloseTo(0.2);
  expect(self.get("leaf")?.ms).toBeCloseTo(0.2);
  expect(self.get("leaf")?.segments).toHaveLength(1);
  expect(byId.get("root")?.durationMs).toBeCloseTo(1.6);
  expect(self.get("root")?.ms).toBeCloseTo(1.4);
  for (const row of waterfall.spans) expect(self.get(row.id)?.ms ?? 0).toBeLessThanOrEqual(row.durationMs + 1e-9);
});

test("widens the lookup until it holds a long trace whose error starts after minute 10", () => {
  const now = T0 + 3_600_000;
  const first = traceLookupWindow(T0, now);
  const located = { traceStartMs: T0, traceEndMs: T0 + 20 * 60_000, rooted: true };

  const wider = widenTraceWindow(first, located, now);
  expect(wider).toEqual({ from: T0 - 600_000, to: T0 + 21 * 60_000 });
  expect((wider?.to ?? 0) > T0 + 15 * 60_000).toBe(true);
  expect(widenTraceWindow(wider as { from: number; to: number }, located, now)).toBeNull();
});

test("keeps a short trace in the first window, and reads the full range once for a trace without its root", () => {
  const now = T0 + 3_600_000;
  const week = MAX_RANGE_MS;
  const first = traceLookupWindow(T0, now);
  const rootless = { traceStartMs: T0, traceEndMs: T0 + 400, rooted: false };
  expect(widenTraceWindow(first, { ...rootless, rooted: true }, now)).toBeNull();

  const full = widenTraceWindow(first, rootless, now);
  expect(full).toEqual({ from: now - week, to: now });
  expect(widenTraceWindow(full as { from: number; to: number }, rootless, now)).toBeNull();
  expect(fullTraceWindow({ traceStartMs: T0 - 120 * 86_400_000 }, now)).toEqual({ from: T0 - 120 * 86_400_000, to: T0 - 120 * 86_400_000 + MAX_RANGE_MS });
});

test("never widens past now or past the longest range one query allows", () => {
  const now = T0 + 60_000;
  const window = { from: T0 - 600_000, to: now };
  expect(widenTraceWindow(window, { traceStartMs: T0, traceEndMs: T0 + 30_000, rooted: true }, now)).toBeNull();
  const old = widenTraceWindow({ from: now - 1000, to: now }, { traceStartMs: now - 120 * 86_400_000, traceEndMs: now, rooted: true }, now);
  expect(old).toEqual({ from: now - MAX_RANGE_MS, to: now });
});

test("spreads the axis ticks from zero to the trace duration", () => {
  expect(axisTicks(640)).toEqual([
    { ms: 0, percent: 0 },
    { ms: 160, percent: 25 },
    { ms: 320, percent: 50 },
    { ms: 480, percent: 75 },
    { ms: 640, percent: 100 },
  ]);
});

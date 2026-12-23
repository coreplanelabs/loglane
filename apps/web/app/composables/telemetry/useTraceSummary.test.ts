import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { setImmediate } from "node:timers/promises";
import { ref } from "vue";

type Window = { from: number; to: number };
type LakeEvent = { startMs: number; endMs: number; spanName?: string; transactionName?: string; root?: boolean; error?: string; span?: boolean };

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
const MINUTE = 60_000;
const NOW = T0 + 6 * 60 * MINUTE;
// The longest window one query reads (MAX_RANGE_MS).
const WEEK = 90 * 86_400_000;
const windows: Window[] = [];
let lake: LakeEvent[] = [];

// The lake counts only the events that start inside the window, as the traces view does.
function summaryOver(window: Window) {
  const seen = lake.filter((event) => window.from <= event.startMs && event.startMs <= window.to);
  if (!seen.length) return null;
  const root = seen.find((event) => event.root);
  return {
    traceId: "t1",
    rootSpanName: root?.spanName ?? "",
    rootTransactionName: root?.transactionName ?? "",
    service: ["api"],
    spans: seen.filter((event) => event.span !== false).length,
    errors: seen.flatMap((event) => (event.error ? [event.error] : [])),
    traceStartMs: Math.min(...seen.map((event) => event.startMs)),
    traceEndMs: Math.max(...seen.map((event) => event.endMs)),
    traceDurationMs: 0,
  };
}

mock.module("../useApi", () => ({
  useApi: () => ({
    telemetry: {
      query: async (requestBody: { timeframe: Window }) => {
        windows.push(requestBody.timeframe);
        const summary = summaryOver(requestBody.timeframe);
        return { traces: summary ? [summary] : [] };
      },
    },
  }),
}));

const { useTraceSummary } = await import("./useTraceSummary");

const realNow = Date.now;
beforeEach(() => {
  windows.length = 0;
  Date.now = () => NOW;
});
afterEach(() => {
  Date.now = realNow;
});

async function summarise(at: number) {
  const { trace, loading } = useTraceSummary(ref("t1"), ref(at));
  for (let tick = 0; tick < 20 && loading.value; tick++) await setImmediate();
  expect(loading.value).toBe(false);
  return trace.value;
}

test("counts an error that starts after minute 10 of a shared link's trace", async () => {
  lake = [
    { startMs: T0, endMs: T0 + 20 * MINUTE, spanName: "POST /purchase", root: true },
    { startMs: T0 + 15 * MINUTE, endMs: T0 + 16 * MINUTE, error: "AccessDenied" },
  ];
  const trace = await summarise(T0);
  expect(windows).toEqual([
    { from: T0 - 10 * MINUTE, to: T0 + 10 * MINUTE },
    { from: T0 - 10 * MINUTE, to: T0 + 21 * MINUTE },
  ]);
  expect(trace?.errors).toEqual(["AccessDenied"]);
  expect(trace?.spans).toBe(2);
});

test("reads the full range for a trace without its root span, so an error two hours later still counts", async () => {
  lake = [
    { startMs: T0, endMs: T0 + 100 },
    { startMs: T0 + 120 * MINUTE, endMs: T0 + 121 * MINUTE, error: "Timeout" },
  ];
  const trace = await summarise(T0);
  expect(windows.at(-1)).toEqual({ from: NOW - WEEK, to: NOW });
  expect(trace?.errors).toEqual(["Timeout"]);
  expect(trace?.spans).toBe(2);
});

test("does not take a log's transaction name as the root span", async () => {
  lake = [
    { startMs: T0, endMs: T0 + 100, transactionName: "pokedex-inventory-async", root: true, span: false },
    { startMs: T0 + 100, endMs: T0 + 200 },
    { startMs: T0 + 90 * MINUTE, endMs: T0 + 91 * MINUTE, error: "Throttled" },
  ];
  const trace = await summarise(T0);
  expect(windows.at(-1)).toEqual({ from: NOW - WEEK, to: NOW });
  expect(trace?.errors).toEqual(["Throttled"]);
});

test("ends a trace that keeps growing past the widening cap with one read over the full range", async () => {
  // Each read finds one more span that starts inside its window and runs 30 minutes past it.
  const chain = Array.from({ length: 8 }, (_, index) => ({ startMs: T0 + (9 + 30 * index) * MINUTE, endMs: T0 + (39 + 30 * index) * MINUTE + 30_000 }));
  lake = [{ startMs: T0, endMs: T0 + MINUTE, spanName: "job", root: true }, ...chain, { startMs: T0 + 5 * 60 * MINUTE, endMs: T0 + 5 * 60 * MINUTE + 1000, error: "Late" }];
  const trace = await summarise(T0);
  expect(windows).toHaveLength(6);
  expect(windows.at(-1)).toEqual({ from: NOW - WEEK, to: NOW });
  expect(trace?.errors).toEqual(["Late"]);
});

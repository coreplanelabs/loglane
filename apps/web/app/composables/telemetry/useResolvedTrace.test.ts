import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { setImmediate } from "node:timers/promises";
import { ref } from "vue";
import type { TelemetryTrace } from "~/utils/telemetry/results";

type Window = { from: number; to: number };
type LakeSpan = { id: string; startMs: number; endMs: number; root?: boolean };

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
const MINUTE = 60_000;
const NOW = T0 + 60 * MINUTE;
let lake: LakeSpan[] = [];
let found = true;
// The 1-based numbers of the summary reads that the API rejects.
let failingSummaryReads = new Set<number>();
let summaryReads = 0;
const reads: Array<{ view: string; timeframe: Window }> = [];

const inside = (window: Window) => lake.filter((span) => window.from <= span.startMs && span.startMs <= window.to);

mock.module("../useApi", () => ({
  useApi: () => ({
    telemetry: {
      query: async (requestBody: { view: string; timeframe: Window }) => {
        reads.push({ view: requestBody.view, timeframe: requestBody.timeframe });
        const seen = found ? inside(requestBody.timeframe) : [];
        if (requestBody.view === "traces") {
          summaryReads += 1;
          if (failingSummaryReads.has(summaryReads)) throw new Error("network");
          const traces = seen.length
            ? [
                {
                  traceId: "t1",
                  rootSpanName: seen.some((span) => span.root) ? "POST /purchase" : "",
                  rootTransactionName: "",
                  service: ["api"],
                  spans: seen.length,
                  errors: [],
                  traceStartMs: Math.min(...seen.map((span) => span.startMs)),
                  traceEndMs: Math.max(...seen.map((span) => span.endMs)),
                  traceDurationMs: 0,
                },
              ]
            : [];
          return { traces };
        }
        const events = seen.map((span) => ({ $metadata: { id: span.id, type: "span", spanId: span.id }, dataset: "otel", timestamp: span.startMs, source: {} }));
        return { events: { events, hasMore: false } };
      },
    },
  }),
}));

const { useResolvedTrace } = await import("./useResolvedTrace");

const realNow = Date.now;
beforeEach(() => {
  reads.length = 0;
  found = true;
  failingSummaryReads = new Set();
  summaryReads = 0;
  Date.now = () => NOW;
});
afterEach(() => {
  Date.now = realNow;
});

// The explorer ran over the last 15 minutes, so its summary only saw the child.
function listedChild(): TelemetryTrace {
  return {
    traceId: "t1",
    rootSpanName: "",
    rootTransactionName: "",
    service: ["api"],
    spans: 1,
    errors: [],
    traceStartMs: T0 + 50 * MINUTE,
    traceEndMs: T0 + 51 * MINUTE,
    traceDurationMs: MINUTE,
  };
}

async function settle(loading: { value: boolean }) {
  for (let tick = 0; tick < 40 && loading.value; tick++) await setImmediate();
  expect(loading.value).toBe(false);
}

test("reads the root that started before the explorer's range, not only the listed child", async () => {
  lake = [
    { id: "root", startMs: T0 + 30 * MINUTE, endMs: T0 + 52 * MINUTE, root: true },
    { id: "child", startMs: T0 + 50 * MINUTE, endMs: T0 + 51 * MINUTE },
  ];
  const { trace, events, loading } = useResolvedTrace(ref(listedChild()));
  await settle(loading);

  expect(trace.value?.traceStartMs).toBe(T0 + 30 * MINUTE);
  expect(events.value.map((event) => event.$metadata.id).sort()).toEqual(["child", "root"]);
  const spanReads = reads.filter((read) => read.view === "events");
  expect(spanReads).toHaveLength(1);
  expect(spanReads[0]?.timeframe.from).toBeLessThanOrEqual(T0 + 30 * MINUTE);
});

test("falls back to the listed bounds when the lookup finds nothing", async () => {
  lake = [{ id: "child", startMs: T0 + 50 * MINUTE, endMs: T0 + 51 * MINUTE }];
  found = false;
  const { trace, loading } = useResolvedTrace(ref(listedChild()));
  await settle(loading);

  expect(trace.value?.traceStartMs).toBe(T0 + 50 * MINUTE);
  expect(reads.filter((read) => read.view === "events").map((read) => read.timeframe)).toEqual([{ from: T0 + 49 * MINUTE, to: T0 + 52 * MINUTE }]);
});

const rootAndChild = (): LakeSpan[] => [
  { id: "root", startMs: T0 + 30 * MINUTE, endMs: T0 + 52 * MINUTE, root: true },
  { id: "child", startMs: T0 + 50 * MINUTE, endMs: T0 + 51 * MINUTE },
];

async function flush() {
  for (let tick = 0; tick < 5; tick++) await setImmediate();
}

test("looks the trace up again when the list returns the same trace with a later end", async () => {
  lake = rootAndChild();
  const listed = ref(listedChild());
  const { trace, events, loading } = useResolvedTrace(listed);
  await settle(loading);

  lake.push({ id: "late", startMs: T0 + 53 * MINUTE, endMs: T0 + 55 * MINUTE });
  listed.value = { ...listedChild(), traceEndMs: T0 + 55 * MINUTE };
  await flush();
  await settle(loading);

  expect(trace.value?.traceEndMs).toBe(T0 + 55 * MINUTE);
  expect(events.value.map((event) => event.$metadata.id).sort()).toEqual(["child", "late", "root"]);
});

test("reports a failed first lookup instead of the listed bounds, and Retry resolves it", async () => {
  lake = rootAndChild();
  failingSummaryReads = new Set([1]);
  const { trace, events, loading, failed, refresh } = useResolvedTrace(ref(listedChild()));
  await settle(loading);

  expect(failed.value).toBe(true);
  expect(trace.value).toBeNull();
  expect(reads.filter((read) => read.view === "events")).toHaveLength(0);

  await refresh();
  await flush();
  await settle(loading);
  expect(failed.value).toBe(false);
  expect(events.value.map((event) => event.$metadata.id).sort()).toEqual(["child", "root"]);
});

test("reports a failed widening read instead of showing the partial trace", async () => {
  lake = rootAndChild();
  failingSummaryReads = new Set([2]);
  const { trace, loading, failed } = useResolvedTrace(ref(listedChild()));
  await settle(loading);

  expect(summaryReads).toBe(2);
  expect(failed.value).toBe(true);
  expect(trace.value).toBeNull();
  expect(reads.filter((read) => read.view === "events")).toHaveLength(0);
});

test("skips the lookup for a trace the caller already resolved, and reads only its spans", async () => {
  lake = rootAndChild();
  const whole: TelemetryTrace = { ...listedChild(), rootSpanName: "POST /purchase", spans: 2, traceStartMs: T0 + 30 * MINUTE, traceEndMs: T0 + 52 * MINUTE };
  const { trace, events, loading } = useResolvedTrace(ref(whole), { resolved: () => true });
  await settle(loading);

  expect(summaryReads).toBe(0);
  expect(trace.value).toEqual(whole);
  expect(events.value.map((event) => event.$metadata.id).sort()).toEqual(["child", "root"]);
});

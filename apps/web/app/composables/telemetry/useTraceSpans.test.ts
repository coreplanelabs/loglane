import { beforeEach, expect, mock, test } from "bun:test";
import { setImmediate } from "node:timers/promises";
import { ref } from "vue";

type Body = { timeframe: { from: number; to: number } };
const calls: Array<{ body: Body; resolve: (value: unknown) => void }> = [];

mock.module("../useApi", () => ({
  useApi: () => ({
    telemetry: {
      query: (requestBody: Body) => new Promise((resolve) => calls.push({ body: requestBody, resolve })),
    },
  }),
}));

const { useTraceSpans } = await import("./useTraceSpans");

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
const answer = (spanIds: string[]) => ({
  events: { events: spanIds.map((spanId) => ({ $metadata: { id: spanId, spanId, type: "span" }, dataset: "otel", timestamp: T0, source: {} })), hasMore: false },
});

beforeEach(() => {
  calls.length = 0;
});

test("reads the spans again when a new summary moves the trace's end, and not when only the object changes", async () => {
  const trace = ref({ traceId: "t1", traceStartMs: T0, traceEndMs: T0 + 1000 });
  const { events } = useTraceSpans(trace);
  await setImmediate();
  expect(calls.map((call) => call.body.timeframe.to)).toEqual([T0 + 61_000]);
  calls[0]?.resolve(answer(["a"]));

  trace.value = { ...trace.value };
  await setImmediate();
  expect(calls).toHaveLength(1);

  trace.value = { ...trace.value, traceEndMs: T0 + 120_000 };
  await setImmediate();
  expect(calls.map((call) => call.body.timeframe.to)).toEqual([T0 + 61_000, T0 + 180_000]);
  calls[1]?.resolve(answer(["a", "late"]));
  await setImmediate();
  expect(events.value.map((event) => event.$metadata.spanId)).toEqual(["a", "late"]);
});

test("keeps the newest read when an older one answers last", async () => {
  const trace = ref({ traceId: "t1", traceStartMs: T0, traceEndMs: T0 + 1000 });
  const { events } = useTraceSpans(trace);
  await setImmediate();
  trace.value = { ...trace.value, traceEndMs: T0 + 120_000 };
  await setImmediate();

  calls[1]?.resolve(answer(["a", "late"]));
  await setImmediate();
  calls[0]?.resolve(answer(["a"]));
  await setImmediate();
  expect(events.value.map((event) => event.$metadata.spanId)).toEqual(["a", "late"]);
});

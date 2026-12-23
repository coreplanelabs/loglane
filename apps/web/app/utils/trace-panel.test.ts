import { expect, test } from "bun:test";
import type { TelemetryTrace } from "~/utils/telemetry/results";
import { wantsNewTab } from "~/utils/table-rows";
import { eventTraceRef, toTraceTarget, traceRefPath, traceTargetFromQuery, withTraceQuery } from "./trace-panel";
import type { TelemetryEvent } from "~/utils/telemetry/results";

const listed: TelemetryTrace = {
  traceId: "t1",
  rootSpanName: "GET /",
  rootTransactionName: "",
  service: ["api"],
  spans: 3,
  errors: [],
  traceStartMs: 1_000,
  traceEndMs: 2_000,
  traceDurationMs: 1_000,
};

test("names a trace by id, by its summary, or by id with a time and a span", () => {
  expect(toTraceTarget("abc")).toEqual({ traceId: "abc", at: null, spanId: null, trace: null });
  expect(toTraceTarget(listed, "s1")).toEqual({ traceId: "t1", at: 1_000, spanId: "s1", trace: listed });
  expect(toTraceTarget({ traceId: "abc", at: 5, spanId: "s2" })).toEqual({ traceId: "abc", at: 5, spanId: "s2", trace: null });
  expect(toTraceTarget({ traceId: "abc", at: Number.NaN })).toEqual({ traceId: "abc", at: null, spanId: null, trace: null });
});

test("writes the open trace into the URL beside the page's own keys, and clears it", () => {
  const written = withTraceQuery({ q: "x" }, { traceId: "t1", at: null, spanId: "s1", trace: listed });
  expect(written).toEqual({ q: "x", trace: "t1", traceAt: "1000", traceSpan: "s1" });
  expect(withTraceQuery({ q: "x", trace: "t1", traceAt: "1000" }, null)).toEqual({ q: "x", trace: undefined, traceAt: undefined, traceSpan: undefined });
});

test("reads the open trace back from the URL", () => {
  expect(traceTargetFromQuery({ trace: "t1", traceAt: "1000", traceSpan: "s1" })).toEqual({ traceId: "t1", at: 1_000, spanId: "s1", trace: null });
  expect(traceTargetFromQuery({ trace: "t1", traceAt: "nope" })).toEqual({ traceId: "t1", at: null, spanId: null, trace: null });
  expect(traceTargetFromQuery({ q: "x" })).toBeNull();
});

test("leaves modified clicks to the browser", () => {
  const click = (init: Partial<MouseEvent>) => ({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, button: 0, ...init }) as MouseEvent;
  expect(wantsNewTab(click({}))).toBe(false);
  expect(wantsNewTab(click({ metaKey: true }))).toBe(true);
  expect(wantsNewTab(click({ ctrlKey: true }))).toBe(true);
  expect(wantsNewTab(click({ button: 1 }))).toBe(true);
});

test("links a trace's full page, on a span when there is one", () => {
  expect(traceRefPath({ traceId: "t 1" })).toBe("/traces/t%201");
  expect(traceRefPath({ traceId: "t1", at: 1000.4 })).toBe("/traces/t1?at=1000");
  expect(traceRefPath({ traceId: "t1", spanId: "s1" })).toBe("/traces/t1?span=s1");
  expect(traceRefPath({ traceId: "t1", at: 1000, spanId: "s1" })).toBe("/traces/t1?at=1000&span=s1");
});

test("finds the trace and span of an event", () => {
  const event = (metadata: Record<string, unknown>) => ({ $metadata: { id: "e", ...metadata }, dataset: "d", timestamp: 500, source: {} }) as unknown as TelemetryEvent;
  expect(eventTraceRef(event({}))).toBeNull();
  expect(eventTraceRef(event({ traceId: "t1", spanId: "s1" }))).toEqual({ traceId: "t1", at: 500, spanId: "s1" });
  expect(eventTraceRef(event({ traceId: "t1", startTime: 400 }))).toEqual({ traceId: "t1", at: 400, spanId: null });
});

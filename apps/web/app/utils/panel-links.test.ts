import { expect, test } from "bun:test";
import { absoluteUrl, siblingIds, spanPagePath, traceEventsExplore } from "./panel-links";
import { decodeExplorerQuery } from "./telemetry/query";

test("a span's link is its trace page with the span picked", () => {
  expect(spanPagePath({ traceId: "t 1", traceStartMs: 1000.4, spanId: "s1" })).toBe("/traces/t%201?at=1000&span=s1");
  expect(absoluteUrl("/markers/m1", "https://loglane.example")).toBe("https://loglane.example/markers/m1");
});

test("explore on a trace's events filters on the trace, and on the span when given", () => {
  const link = traceEventsExplore({ traceId: "t1", startMs: 120_000, endMs: 180_000, spanId: "s1" });
  expect(link.path).toBe("/explore");
  const query = decodeExplorerQuery(link.query.q);
  expect(query?.view).toBe("events");
  expect(query?.range).toEqual({ kind: "absolute", from: 60_000, to: 240_000 });
  expect(query?.filters.map((filter) => [filter.key, filter.value])).toEqual([
    ["$metadata.traceId", "t1"],
    ["$metadata.spanId", "s1"],
  ]);
});

test("siblings are the items either side, none at the ends", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  expect(siblingIds(items, "b", (item) => item.id)).toEqual({ previous: "a", next: "c" });
  expect(siblingIds(items, "a", (item) => item.id)).toEqual({ previous: null, next: "b" });
  expect(siblingIds(items, "c", (item) => item.id)).toEqual({ previous: "b", next: null });
  expect(siblingIds(items, "x", (item) => item.id)).toEqual({ previous: null, next: null });
});

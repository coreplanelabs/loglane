import { describe, expect, test } from "bun:test";
import { clampRange, exploreStartRange, ingestionChoiceFor, pageRange, parseStoredRange, rangeForIngestion, routeRange, sameRange, withRouteRange } from "./global-timeframe";
import { defaultExplorerQuery, type TimeRange } from "./telemetry/query";

const HOUR = 3_600_000;
const DAY = 86_400_000;
const hour: TimeRange = { kind: "relative", ms: HOUR };
const span: TimeRange = { kind: "absolute", from: 1_000, to: 5_000 };

describe("reading the stored range", () => {
  test("well-formed ranges read back", () => {
    expect(parseStoredRange(JSON.stringify(hour))).toEqual(hour);
    expect(parseStoredRange(JSON.stringify(span))).toEqual(span);
  });

  test("anything else reads as none", () => {
    for (const raw of [
      null,
      undefined,
      "",
      "not json",
      "null",
      "42",
      '{"kind":"relative","ms":0}',
      '{"kind":"relative","ms":"3600000"}',
      '{"kind":"absolute","from":5,"to":5}',
      '{"kind":"other"}',
    ]) {
      expect(parseStoredRange(raw)).toBeNull();
    }
  });
});

describe("holding a range to a page's limit", () => {
  test("a short range is untouched", () => {
    expect(clampRange(hour, 31)).toBe(hour);
    expect(clampRange(span, 31)).toBe(span);
  });

  test("a long relative range becomes the last N days", () => {
    expect(clampRange({ kind: "relative", ms: 90 * DAY }, 31)).toEqual({ kind: "relative", ms: 31 * DAY });
    expect(clampRange({ kind: "relative", ms: 90 * DAY }, 7)).toEqual({ kind: "relative", ms: 7 * DAY });
  });

  test("a long absolute range keeps its end", () => {
    expect(clampRange({ kind: "absolute", from: 0, to: 40 * DAY }, 31)).toEqual({ kind: "absolute", from: 9 * DAY, to: 40 * DAY });
  });

  test("the limit defaults to the query limit", () => {
    expect(clampRange({ kind: "relative", ms: 120 * DAY })).toEqual({ kind: "relative", ms: 90 * DAY });
  });
});

test("comparing ranges", () => {
  expect(sameRange(hour, { kind: "relative", ms: HOUR })).toBe(true);
  expect(sameRange(span, { kind: "absolute", from: 1_000, to: 5_000 })).toBe(true);
  expect(sameRange(hour, span)).toBe(false);
  expect(sameRange(null, null)).toBe(true);
  expect(sameRange(hour, null)).toBe(false);
});

describe("a page's range", () => {
  test("the URL's range when it carries one", () => {
    expect(routeRange({ last: "10800000" })).toEqual({ kind: "relative", ms: 3 * HOUR });
    expect(routeRange({ from: "1000", to: "5000", tab: "x" })).toEqual(span);
    expect(routeRange({ tab: "x" })).toBeNull();
    expect(routeRange({ last: "abc" })).toBeNull();
  });

  test("the URL wins over the global range, which wins over the page's default", () => {
    const week: TimeRange = { kind: "relative", ms: 7 * DAY };
    expect(pageRange({ last: "10800000" }, span, week)).toEqual({ kind: "relative", ms: 3 * HOUR });
    expect(pageRange({}, span, week)).toEqual(span);
    expect(pageRange({}, null, week)).toEqual(week);
  });

  test("the global range is held to the page's limit", () => {
    expect(pageRange({}, { kind: "relative", ms: 90 * DAY }, hour, 14)).toEqual({ kind: "relative", ms: 14 * DAY });
  });
});

describe("writing a range into a page's URL", () => {
  test("replaces any range and keeps the other keys", () => {
    expect(withRouteRange({ from: "1", to: "2", tab: "errors" }, hour)).toEqual({ tab: "errors", last: String(HOUR) });
    expect(withRouteRange({ last: "5", focus: ["a", "b"] }, span)).toEqual({ focus: ["a", "b"], from: "1000", to: "5000" });
  });

  test("drops the keys a new range resets, and empty values", () => {
    expect(withRouteRange({ page: "3", q: "", search: "api" }, hour, ["page"])).toEqual({ search: "api", last: String(HOUR) });
  });
});

describe("Health's windows", () => {
  test("a relative range opens on the smallest window that covers it", () => {
    expect(ingestionChoiceFor(hour)).toEqual({ window: "1d", custom: null });
    expect(ingestionChoiceFor({ kind: "relative", ms: 7 * DAY })).toEqual({ window: "7d", custom: null });
    expect(ingestionChoiceFor({ kind: "relative", ms: 14 * DAY })).toEqual({ window: "30d", custom: null });
    expect(ingestionChoiceFor({ kind: "relative", ms: 365 * DAY })).toEqual({ window: "90d", custom: null });
  });

  test("an absolute range is a span, held to 90 days", () => {
    expect(ingestionChoiceFor(span)).toEqual({ window: null, custom: { from: 1_000, to: 5_000 } });
    expect(ingestionChoiceFor({ kind: "absolute", from: 0, to: 100 * DAY })).toEqual({ window: null, custom: { from: 10 * DAY, to: 100 * DAY } });
  });

  test("a pick on Health becomes a range", () => {
    expect(rangeForIngestion("7d", null)).toEqual({ kind: "relative", ms: 7 * DAY });
    expect(rangeForIngestion("1d", { from: 1_000, to: 5_000 })).toEqual(span);
  });
});

describe("Explorer's starting range", () => {
  test("a fresh page takes the global range, held to the limit", () => {
    expect(exploreStartRange(defaultExplorerQuery(), false, span).range).toEqual(span);
    expect(exploreStartRange(defaultExplorerQuery(), false, { kind: "relative", ms: 60 * DAY }, 31).range).toEqual({ kind: "relative", ms: 31 * DAY });
  });

  test("a query from the URL (a saved query's too) keeps its own range", () => {
    const query = { ...defaultExplorerQuery(), range: hour };
    expect(exploreStartRange(query, true, span)).toBe(query);
  });

  test("without a global range the default query is untouched", () => {
    const query = defaultExplorerQuery();
    expect(exploreStartRange(query, false, null)).toBe(query);
  });
});

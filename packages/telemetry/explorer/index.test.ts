import { describe, expect, test } from "bun:test";
import {
  buildKeysRequest,
  buildQueryRequest,
  buildValuesRequest,
  decodeExplorerQuery,
  defaultExplorerQuery,
  encodeExplorerQuery,
  type ExplorerQuery,
  filterValue,
  bucketWidthLabel,
  bucketWidthFor,
  granularityOptionsFor,
  MAX_RANGE_MS,
  rangeShortLabel,
  sanitizeExplorerQuery,
} from "./index";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const MINUTE = 60_000;

function query(overrides: Partial<ExplorerQuery> = {}): ExplorerQuery {
  return { ...defaultExplorerQuery(), ...overrides };
}

describe("explorer query in the URL", () => {
  test("a query survives encoding and decoding, including non-ASCII text", () => {
    const original = query({
      view: "events",
      range: { kind: "absolute", from: NOW - 60 * MINUTE, to: NOW },
      bucketMs: MINUTE,
      datasets: ["otel", "lambda-logs"],
      calculations: [{ operator: "count" }, { operator: "p99", key: "$metadata.duration", keyType: "number", alias: "Latency" }],
      filters: [{ key: "$metadata.service", type: "string", operation: "eq", value: "checkout-ünïcode" }],
      filterCombination: "or",
      needle: { value: "timeout", isRegex: true, matchCase: true },
      groupBys: [{ type: "string", value: "$metadata.service" }],
      orderBy: { value: "Latency", order: "asc" },
      limit: 20,
    });
    const encoded = encodeExplorerQuery(original);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeExplorerQuery(encoded)).toEqual(original);
  });

  test("a missing or unreadable parameter opens the default query", () => {
    expect(decodeExplorerQuery(undefined)).toEqual(defaultExplorerQuery());
    expect(decodeExplorerQuery("not base64 json")).toEqual(defaultExplorerQuery());
    expect(decodeExplorerQuery(["a", "b"])).toEqual(defaultExplorerQuery());
  });

  test("unknown values fall back field by field", () => {
    const decoded = sanitizeExplorerQuery({
      view: "kaleidoscope",
      range: { kind: "relative", ms: 90 * 24 * 60 * MINUTE },
      calculations: [{ operator: "count" }, { operator: "median_of_doom" }, "junk"],
      filters: [
        { key: "a", operation: "wat" },
        { key: "b", operation: "gt", type: "number", value: 5 },
      ],
      groupBys: [{ value: "" }, { value: "$metadata.level" }],
      orderBy: { value: "count", order: "sideways" },
      limit: 1000,
    });
    expect(decoded.view).toBe("calculations");
    expect(decoded.range).toEqual({ kind: "relative", ms: MAX_RANGE_MS });
    expect(decoded.calculations).toEqual([{ operator: "count" }]);
    expect(decoded.filters).toEqual([{ key: "b", operation: "gt", type: "number", value: "5" }]);
    expect(decoded.groupBys).toEqual([{ value: "$metadata.level", type: "string" }]);
    expect(decoded.orderBy).toEqual({ value: "count", order: "desc" });
    expect(decoded.limit).toBe(100);
  });

  test("an empty calculation list stays empty instead of reverting to count", () => {
    expect(sanitizeExplorerQuery({ calculations: [] }).calculations).toEqual([]);
  });
});

describe("query request", () => {
  test("a relative range ends now and the default query sends only count", () => {
    expect(buildQueryRequest(query(), { now: NOW })).toEqual({
      timeframe: { from: NOW - 60 * MINUTE, to: NOW },
      view: "calculations",
      parameters: { calculations: [{ operator: "count" }] },
      bucketMs: MINUTE,
    });
  });

  test("incomplete builder rows stay out of the request", () => {
    const request = buildQueryRequest(
      query({
        calculations: [{ operator: "count" }, { operator: "max" }],
        filters: [
          { key: "", type: "string", operation: "eq", value: "x" },
          { key: "$metadata.statusCode", type: "number", operation: "gte", value: "500" },
          { key: "$metadata.statusCode", type: "number", operation: "gt", value: "abc" },
          { key: "$metadata.error", type: "string", operation: "exists" },
          { key: "region", type: "string", operation: "in", value: "  " },
        ],
        needle: { value: "   " },
      }),
      { now: NOW },
    );
    expect(request.parameters).toEqual({
      calculations: [{ operator: "count" }],
      filters: [
        { key: "$metadata.statusCode", type: "number", operation: "gte", value: 500 },
        { key: "$metadata.error", type: "string", operation: "exists" },
      ],
      filterCombination: "and",
    });
  });

  test("an order that names no calculation is dropped, one that does is sent", () => {
    const base = { calculations: [{ operator: "count" as const }, { operator: "avg" as const, key: "$metadata.duration", alias: "Avg" }] };
    expect(buildQueryRequest(query({ ...base, orderBy: { value: "max(x)", order: "desc" } }), { now: NOW }).parameters?.orderBy).toBeUndefined();
    expect(buildQueryRequest(query({ ...base, orderBy: { value: "Avg", order: "asc" } }), { now: NOW }).parameters?.orderBy).toEqual({
      value: "Avg",
      order: "asc",
    });
  });

  test("the events view pages with the cursor of the last event", () => {
    const request = buildQueryRequest(query({ view: "events", bucketMs: MINUTE }), { now: NOW, offset: "1764676800000:abc" });
    expect(request.limit).toBe(100);
    expect(request.offset).toBe("1764676800000:abc");
    expect(request.offsetDirection).toBe("next");
    expect(request.bucketMs).toBe(MINUTE);
    expect(request.granularity).toBeUndefined();
  });

  test("filter values take the type of their key", () => {
    expect(filterValue({ key: "k", type: "number", operation: "eq", value: "1.5" })).toBe(1.5);
    expect(filterValue({ key: "k", type: "number", operation: "in", value: "1,2" })).toBe("1,2");
    expect(filterValue({ key: "k", type: "boolean", operation: "eq", value: "false" })).toBe(false);
    expect(filterValue({ key: "k", type: "boolean", operation: "eq", value: "maybe" })).toBeUndefined();
    expect(filterValue({ key: "k", type: "string", operation: "is_null", value: "x" })).toBeUndefined();
  });

  test("keys read the chosen datasets and values of the dataset key read all of them", () => {
    const withDatasets = query({ datasets: ["otel"] });
    expect(buildKeysRequest(withDatasets, { now: NOW, search: " dur " })).toEqual({
      timeframe: { from: NOW - 60 * MINUTE, to: NOW },
      limit: 200,
      datasets: ["otel"],
      keyNeedle: { value: "dur" },
    });
    expect(buildValuesRequest(withDatasets, { now: NOW, key: "dataset", type: "string" }).datasets).toBeUndefined();
    expect(buildValuesRequest(withDatasets, { now: NOW, key: "$metadata.service", type: "string" }).datasets).toEqual(["otel"]);
  });
});

describe("granularity", () => {
  test("Auto sends the detail width for the window, and a chosen width is sent as it is", () => {
    expect(bucketWidthFor(60 * MINUTE, undefined)).toBe(MINUTE);
    expect(bucketWidthFor(15 * MINUTE, undefined)).toBe(15_000);
    expect(bucketWidthFor(5 * 60 * MINUTE + MINUTE, undefined)).toBe(5 * MINUTE);
    expect(bucketWidthFor(300_001, undefined)).toBe(5_000);
    expect(bucketWidthFor(60 * MINUTE, 5 * MINUTE)).toBe(5 * MINUTE);
  });

  test("the options for a window draw at least two and at most 500 buckets", () => {
    const labels = granularityOptionsFor(15 * MINUTE).map((option) => option.label);
    expect(labels).toEqual(["10 secs", "30 secs", "1 min", "5 mins"]);
  });
});

test("a bucket width reads as one unit", () => {
  expect(bucketWidthLabel(15_000)).toBe("15 secs");
  expect(bucketWidthLabel(MINUTE)).toBe("1 min");
  expect(bucketWidthLabel(120 * MINUTE)).toBe("2 hrs");
  expect(bucketWidthLabel(24 * 60 * MINUTE)).toBe("1 day");
});

describe("range label", () => {
  test("a preset reads as its short label and an absolute range in UTC", () => {
    expect(rangeShortLabel({ kind: "relative", ms: 15 * MINUTE })).toBe("15m");
    expect(rangeShortLabel({ kind: "absolute", from: NOW - 60 * MINUTE, to: NOW })).toBe("Dec 2, 11:00 to Dec 2, 12:00 UTC");
  });
});

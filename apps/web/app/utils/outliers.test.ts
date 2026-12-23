import { describe, expect, test } from "bun:test";
import type { OutlierDimension } from "@loglane/telemetry/query";
import { decodeOutliers, dimensionHeadline, dumbbellRows, encodeOutliers, notableDifferences, searchDimensions } from "./outliers";

const dimension = (key: string, score: number, values: Array<[string, number, number]>): OutlierDimension => ({
  key,
  type: "string",
  score,
  binned: false,
  values: values.map(([value, selectionShare, baselineShare]) => ({ value, selection: 0, baseline: 0, selectionShare, baselineShare })),
});

const dimensions = [
  dimension("http.route", 0.8, [
    ["/api/checkout", 0.85, 0.05],
    ["(other)", 0.1, 0.9],
  ]),
  dimension("$metadata.spanName", 0.78, [["/api/checkout", 0.84, 0.06]]),
  dimension("region", 0.4, [
    ["us", 0.2, 0.6],
    ["eu", 0.8, 0.4],
  ]),
  dimension("level", 0.1, [["info", 0.5, 0.6]]),
];

test("one sentence per field that differs, its most moved value, no repeats", () => {
  const notes = notableDifferences(dimensions);
  expect(notes.map((note) => [note.key, note.value])).toEqual([
    ["http.route", "/api/checkout"],
    ["region", "eu"],
  ]);
});

test("search matches names and values", () => {
  expect(searchDimensions(dimensions, "REG").map((d) => d.key)).toEqual(["region"]);
  expect(searchDimensions(dimensions, "checkout").map((d) => d.key)).toEqual(["http.route", "$metadata.spanName"]);
  expect(searchDimensions(dimensions, " ")).toHaveLength(4);
});

test("a card's headline says its most moved value in words", () => {
  expect(
    dimensionHeadline(
      dimension("method", 0.5, [
        ["POST", 0.56, 0.07],
        ["(none)", 0.22, 0.58],
        ["GET", 0.21, 0.35],
      ]),
    ),
  ).toBe("POST is 8× more common in the selection");
  expect(
    dimensionHeadline(
      dimension("status", 0.5, [
        ["500", 0.3, 0.05],
        ["200", 0.5, 0.95],
      ]),
    ),
  ).toBe("200 is 1.9× less common in the selection");
  expect(
    dimensionHeadline(
      dimension("status", 0.5, [
        ["500", 0.4, 0],
        ["200", 0.6, 0.9],
        ["404", 0, 0.1],
      ]),
    ),
  ).toBe("500 is only in the selection");
  expect(
    dimensionHeadline(
      dimension("user", 0.5, [
        ["(none)", 0.1, 0.5],
        ["(other)", 0.9, 0.1],
      ]),
    ),
  ).toBe("A missing value is 5× less common in the selection");
  expect(dimensionHeadline(dimension("flat", 0, [["a", 0.5, 0.5]]))).toBeNull();
});

test("rows put the most moved values first, bins stay in value order", () => {
  const rows = dumbbellRows(
    dimension("method", 0.5, [
      ["GET", 0.21, 0.35],
      ["POST", 0.56, 0.07],
      ["(none)", 0.22, 0.58],
    ]),
  );
  expect(rows.map((row) => row.value)).toEqual(["POST", "(none)", "GET"]);
  const bins = {
    ...dimension("ms", 0.5, [
      ["0 – 10", 0.1, 0.5],
      ["10 – 20", 0.9, 0.5],
    ]),
    binned: true,
  };
  expect(dumbbellRows(bins).map((row) => row.value)).toEqual(["0 – 10", "10 – 20"]);
  expect(dimensionHeadline(bins)).toBe("Values in 10 – 20 are 1.8× more common in the selection");
});

describe("the open comparison in the URL", () => {
  test("round-trips a span and a heatmap box", () => {
    const span = { index: 0, selection: { from: 1_000, to: 2_000 } };
    expect(decodeOutliers(encodeOutliers(span))).toEqual(span);
    const box = { index: 1, selection: { from: 1_000, to: 2_000, key: "$metadata.duration", min: 120, max: 480.5 } };
    const encoded = encodeOutliers(box);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeOutliers(encoded)).toEqual(box);
  });

  test("anything else opens nothing", () => {
    expect(decodeOutliers(undefined)).toBeNull();
    expect(decodeOutliers("not base64 json")).toBeNull();
    expect(decodeOutliers(encodeOutliers({ index: 0, selection: { from: 5, to: 1 } }))).toBeNull();
    expect(decodeOutliers(encodeOutliers({ index: -1, selection: { from: 1, to: 5 } }))).toBeNull();
  });
});

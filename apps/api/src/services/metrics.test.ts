import { describe, expect, test } from "bun:test";
import {
  bucketsOf,
  counterCalculation,
  counterDeltas,
  histogramDeltas,
  histogramQuantile,
  inferMetricType,
  metricsFromRows,
  parseTemporality,
  percentileCalculations,
  type RawPoint,
  rawPoint,
} from "./metrics";

const point = (overrides: Partial<RawPoint>): RawPoint => ({ t: 0, series: "s", group: null, value: null, start: null, cumulative: true, ...overrides });
const none = { hasValue: false, hasCount: false, hasBuckets: false, hasScale: false, hasQuantiles: false, temporality: null };

describe("metric types", () => {
  test("are inferred from the fields the OTLP receiver writes", () => {
    expect(inferMetricType({ ...none, hasValue: true })).toBe("gauge");
    expect(inferMetricType({ ...none, hasValue: true, temporality: "cumulative" })).toBe("sum");
    expect(inferMetricType({ ...none, hasCount: true, hasBuckets: true, temporality: "delta" })).toBe("histogram");
    expect(inferMetricType({ ...none, hasCount: true, hasScale: true, temporality: "delta" })).toBe("exponential_histogram");
    expect(inferMetricType({ ...none, hasCount: true, hasQuantiles: true })).toBe("summary");
    expect(inferMetricType(none)).toBe("unknown");
  });

  test("temporality reads the number or the enum name", () => {
    expect(parseTemporality(1, null)).toBe("delta");
    expect(parseTemporality("2", null)).toBe("cumulative");
    expect(parseTemporality(null, "AGGREGATION_TEMPORALITY_CUMULATIVE")).toBe("cumulative");
    expect(parseTemporality(null, null)).toBeNull();
  });

  test("rows per service fold into one metric", () => {
    const metrics = metricsFromRows([
      { metricName: "http.requests", service: "api", n: 10, lastMs: 5, hasValue: 1, temporalityNum: 2, monotonic: "true", unit: "1" },
      { metricName: "http.requests", service: "web", n: 4, lastMs: 9, hasValue: 1, temporalityNum: null, monotonic: null },
    ]);
    expect(metrics).toEqual([{ name: "http.requests", type: "sum", temporality: "cumulative", monotonic: true, unit: "1", points: 14, lastSeenAt: 9, services: ["api", "web"] }]);
  });
});

describe("counters", () => {
  test("a cumulative counter's increase is the difference between points, and a restart counts from zero", () => {
    const deltas = counterDeltas([
      point({ t: 1, value: 10 }),
      point({ t: 2, value: 15 }),
      point({ t: 3, value: 3 }),
      point({ t: 4, value: 7 }),
      point({ t: 2, value: 100, series: "other" }),
    ]);
    expect(deltas.map((delta) => delta.value)).toEqual([5, 3, 4]);
  });

  test("a new start time is a restart even when the value grew", () => {
    const deltas = counterDeltas([point({ t: 1, value: 10, start: 0 }), point({ t: 2, value: 12, start: 1 })]);
    expect(deltas.map((delta) => delta.value)).toEqual([12]);
  });

  test("delta points are their own increase", () => {
    expect(counterDeltas([point({ t: 1, value: 4, cumulative: false }), point({ t: 2, value: 6, cumulative: false })]).map((d) => d.value)).toEqual([4, 6]);
  });

  test("rate divides each bucket's increase by its width", () => {
    const timeframe = { from: 0, to: 120_000 };
    const deltas = [
      { t: 10_000, group: "a", value: 60 },
      { t: 70_000, group: "a", value: 120 },
      { t: 70_000, group: "b", value: 6 },
    ];
    const result = counterCalculation(deltas, "rate", { timeframe, bucketMs: 60_000, groupKey: "route", groupType: "string", label: "requests" });
    expect(result.alias).toBe("rate(requests)");
    expect(result.aggregates.map((aggregate) => [aggregate.groups[0]?.value, aggregate.value])).toEqual([
      ["a", 1.5],
      ["b", 0.05],
    ]);
    expect(result.series.map((bucket) => bucket.data.map((aggregate) => aggregate.value))).toEqual([
      [1, 0],
      [2, 0.1],
    ]);
    const increase = counterCalculation(
      deltas.map((delta) => ({ ...delta, group: null })),
      "increase",
      { timeframe, bucketMs: 60_000, label: "requests" },
    );
    expect(increase.aggregates[0]?.value).toBe(186);
  });
});

describe("histograms", () => {
  test("bucket attributes come back as arrays", () => {
    expect(bucketsOf(["count", "bucketCounts.1", "bucketCounts.0", "explicitBounds.0"], [9, 4, 5, 10])).toEqual({ counts: [5, 4], bounds: [10] });
  });

  test("quantiles interpolate inside the bucket that holds the rank", () => {
    // 10 in (0, 10], 10 in (10, 20], none above.
    expect(histogramQuantile([10, 10, 0], [10, 20], 0.5)).toBe(10);
    expect(histogramQuantile([10, 10, 0], [10, 20], 0.75)).toBe(15);
    expect(histogramQuantile([0, 0, 5], [10, 20], 0.99)).toBe(20);
    expect(histogramQuantile([0, 0], [10], 0.5)).toBeNull();
  });

  test("cumulative bucket counts are differenced per series before they are merged", () => {
    const deltas = histogramDeltas([
      point({ t: 1, counts: [1, 1, 0], bounds: [10, 20] }),
      point({ t: 2, counts: [11, 1, 0], bounds: [10, 20] }),
      point({ t: 2, counts: [0, 5, 0], bounds: [10, 20], cumulative: false, series: "d" }),
    ]);
    expect(deltas.map((delta) => delta.counts)).toEqual([
      [10, 0, 0],
      [0, 5, 0],
    ]);
    const { calculations, skipped } = percentileCalculations(deltas, [0.5], { timeframe: { from: 0, to: 60_000 }, label: "latency" });
    expect(skipped).toBe(0);
    expect(calculations[0]?.alias).toBe("p50(latency)");
    // 10 in (0, 10] and 5 in (10, 20]: rank 7.5 falls in the first bucket.
    expect(calculations[0]?.aggregates[0]?.value).toBe(7.5);
  });

  test("points with other bounds than most are skipped, not mixed in", () => {
    const deltas = [
      { t: 1, group: null, counts: [1, 0], bounds: [10] },
      { t: 1, group: null, counts: [1, 0], bounds: [10] },
      { t: 1, group: null, counts: [1, 0], bounds: [5] },
    ];
    expect(percentileCalculations(deltas, [0.5], { timeframe: { from: 0, to: 60_000 }, label: "x" }).skipped).toBe(1);
  });
});

describe("the series of a point", () => {
  const row = (shard: number, tsMs: number, value: number) => ({
    tsMs,
    series: "abc",
    value,
    startMs: 1,
    temporalityNum: 2,
    numAttrNames: ["shard", "value", "startTime", "aggregationTemporality", "bucketCounts.0"],
    numAttrValues: [shard, value, 1, 2, value],
  });
  const read = (r: Record<string, unknown>) => rawPoint(r, { buckets: false, defaultCumulative: true });

  test("numeric attributes tell two counters apart, so neither looks like a restart of the other", () => {
    const points = [row(1, 1, 100), row(2, 2, 5), row(1, 3, 110), row(2, 4, 6)].map(read);
    expect(counterDeltas(points).map((delta) => delta.value)).toEqual([10, 1]);
  });

  test("the point's own numbers are not part of it", () => {
    expect(read(row(1, 1, 100)).series).toBe(read(row(1, 2, 250)).series);
    expect(read({ series: "abc" }).series).toBe("abc");
  });
});

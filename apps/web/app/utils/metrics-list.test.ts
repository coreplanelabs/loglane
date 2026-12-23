import { describe, expect, test } from "bun:test";
import { formatPoints, metricTypeBadge, metricTypeKey } from "./metrics-list";

describe("metricTypeBadge", () => {
  test("a monotonic sum reads as a counter", () => {
    expect(metricTypeBadge({ type: "sum", monotonic: true })).toBe("Counter");
    expect(metricTypeKey({ type: "sum", monotonic: true })).toBe("counter");
  });
  test("other types keep their short names", () => {
    expect(metricTypeBadge({ type: "sum", monotonic: false })).toBe("Sum");
    expect(metricTypeBadge({ type: "exponential_histogram", monotonic: null })).toBe("Exp. histogram");
    expect(metricTypeKey({ type: "gauge", monotonic: null })).toBe("gauge");
  });
});

describe("formatPoints", () => {
  test("exact below ten thousand, compact above", () => {
    expect(formatPoints(9_999)).toBe("9,999");
    expect(formatPoints(12_345)).toBe("12.3K");
  });
});

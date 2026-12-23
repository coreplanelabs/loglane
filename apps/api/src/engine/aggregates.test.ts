import { describe, expect, test } from "bun:test";
import { PERCENTILE_WEIGHT_SCALE, waeAggregateSql } from "./aggregates";

describe("fast path percentile weight", () => {
  test("the SQL casts the scaled sampler weight and multiplies by the sample interval", () => {
    expect(waeAggregateSql({ operator: "p99", key: "$metadata.duration" })).toBe(
      `quantileExactWeighted(0.99)(double2, toUInt32(round(double4 * ${PERCENTILE_WEIGHT_SCALE})) * toUInt32(double6) * _sample_interval)`,
    );
  });
});

import { describe, expect, test } from "bun:test";
import { detailBucketGrainMs } from "@loglane/core/bucketing";
import { bucketPlan, bucketStarts, lakeBucketSql, MAX_GRANULARITY, trailingBucketPlan, waeBucketSql } from "./buckets";

const END = Date.UTC(2026, 11, 3, 12, 0, 0);
const MINUTE = 60_000;

describe("bucket plan with a bucket width", () => {
  test("keeps the requested clock-aligned width over custom ranges", () => {
    for (const windowMs of [300_001, 5 * 60 * MINUTE + MINUTE, 47 * MINUTE + 13_000]) {
      const timeframe = { from: END - windowMs, to: END };
      const grainMs = detailBucketGrainMs(windowMs);
      const plan = bucketPlan(timeframe, undefined, grainMs);
      expect(plan.grainMs).toBe(grainMs);
      expect(plan.startMs % grainMs).toBe(0);
      expect(plan.count).toBeGreaterThanOrEqual(60);
    }
  });

  test("the width wins over a bucket count", () => {
    expect(bucketPlan({ from: END - 60 * MINUTE, to: END }, 7, MINUTE).grainMs).toBe(MINUTE);
  });

  test("widens a width that would need more than the bucket limit", () => {
    const plan = bucketPlan({ from: END - 7 * 24 * 60 * MINUTE, to: END }, undefined, 1_000);
    expect(plan.count).toBeLessThanOrEqual(MAX_GRANULARITY + 1);
  });
});

describe("trailing bucket plan", () => {
  test("its buckets end at the window's end, so the newest is whole", () => {
    const to = Date.UTC(2026, 11, 9, 14, 47, 30);
    const timeframe = { from: to - 7 * 24 * 60 * MINUTE, to };
    const plan = trailingBucketPlan(timeframe, 60);
    const starts = bucketStarts(plan);
    expect((starts.at(-1) ?? 0) + plan.grainMs).toBe(to);
    expect(starts[0]).toBeLessThanOrEqual(timeframe.from);
    expect(new Set(starts.map((start) => ((start % plan.grainMs) + plan.grainMs) % plan.grainMs))).toEqual(new Set([plan.offsetMs ?? 0]));
  });

  test("the SQL puts each event in the plan's shifted buckets", () => {
    const plan = { grainMs: 1000, startMs: 300, count: 3, offsetMs: 300 };
    expect(lakeBucketSql(plan)).toContain("- 300) / 1000");
    expect(waeBucketSql(plan, "ts")).toBe("floor((ts - 300) / 1000) * 1000 + 300");
    expect(waeBucketSql({ grainMs: 1000, startMs: 0, count: 3 }, "ts")).toBe("floor(ts / 1000) * 1000");
  });
});

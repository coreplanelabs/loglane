import { type AlignedBuckets, bucketGrainMs, isoBucketTime } from "@loglane/core/bucketing";
import type { Aggregate, SeriesPoint, Timeframe } from "@loglane/telemetry/query";

export const MAX_GRANULARITY = 500;
const MIN_GRAIN_MS = 1_000;

// Every clock-aligned bucket that holds part of [from, to) is in the plan, the partial first and
// last buckets included, so the series covers each event that the window holds.
export function bucketPlan(timeframe: Timeframe, granularity?: number, bucketMs?: number): AlignedBuckets {
  const windowMs = timeframe.to - timeframe.from;
  const grainMs = bucketMs
    ? windowMs / bucketMs <= MAX_GRANULARITY
      ? bucketMs
      : requestedGrainMs(windowMs, MAX_GRANULARITY)
    : granularity
      ? requestedGrainMs(windowMs, granularity)
      : bucketGrainMs(windowMs);
  const startMs = Math.floor(timeframe.from / grainMs) * grainMs;
  const lastStartMs = Math.floor((timeframe.to - 1) / grainMs) * grainMs;
  return { grainMs, startMs, count: (lastStartMs - startMs) / grainMs + 1 };
}

// The same grain as bucketPlan, with the buckets shifted to end exactly at the window's end: the newest
// bucket is whole instead of still filling, so a view that drops partial buckets keeps the latest traffic
// and drops only a partial bucket at the window's start.
export function trailingBucketPlan(timeframe: Timeframe, granularity?: number, bucketMs?: number): AlignedBuckets {
  const { grainMs } = bucketPlan(timeframe, granularity, bucketMs);
  const offsetMs = ((timeframe.to % grainMs) + grainMs) % grainMs;
  const startMs = Math.floor((timeframe.from - offsetMs) / grainMs) * grainMs + offsetMs;
  const lastStartMs = timeframe.to - grainMs;
  return { grainMs, startMs, count: Math.max(1, Math.round((lastStartMs - startMs) / grainMs) + 1), offsetMs };
}

function requestedGrainMs(windowMs: number, granularity: number): number {
  const raw = windowMs / Math.min(granularity, MAX_GRANULARITY);
  return Math.max(MIN_GRAIN_MS, Math.ceil(raw / MIN_GRAIN_MS) * MIN_GRAIN_MS);
}

export function bucketStarts(plan: AlignedBuckets): number[] {
  return Array.from({ length: plan.count }, (_, i) => plan.startMs + i * plan.grainMs);
}

export function lakeBucketSql(plan: AlignedBuckets): string {
  const offset = plan.offsetMs ?? 0;
  if (!offset) return `CAST(FLOOR(date_part('epoch', "timestamp") * 1000 / ${plan.grainMs}) AS BIGINT) * ${plan.grainMs}`;
  return `CAST(FLOOR((date_part('epoch', "timestamp") * 1000 - ${offset}) / ${plan.grainMs}) AS BIGINT) * ${plan.grainMs} + ${offset}`;
}

export function waeBucketSql(plan: AlignedBuckets, timestampColumn: string): string {
  const offset = plan.offsetMs ?? 0;
  if (!offset) return `floor(${timestampColumn} / ${plan.grainMs}) * ${plan.grainMs}`;
  return `floor((${timestampColumn} - ${offset}) / ${plan.grainMs}) * ${plan.grainMs} + ${offset}`;
}

export type BucketRow = { bucketMs: number; groupKey: string; aggregate: Aggregate };

// Lays rows on the aligned grid. Every grid bucket appears with bucket-start ISO-Z time; a bucket
// with no row for a group gets a zero entry when `zeroFill` is set (counts and sums), and none
// otherwise (an average of nothing is not zero).
export function toSeries(plan: AlignedBuckets, rows: BucketRow[], groupOrder: Array<{ key: string; groups: Aggregate["groups"] }>, zeroFill: boolean): SeriesPoint[] {
  const byBucket = new Map<number, Map<string, Aggregate>>();
  for (const row of rows) {
    const index = Math.floor((row.bucketMs - plan.startMs) / plan.grainMs);
    if (index < 0 || index >= plan.count) continue;
    const start = plan.startMs + index * plan.grainMs;
    let groups = byBucket.get(start);
    if (!groups) {
      groups = new Map();
      byBucket.set(start, groups);
    }
    groups.set(row.groupKey, row.aggregate);
  }
  const interval = plan.grainMs / 1000;
  return bucketStarts(plan).map((start) => {
    const present = byBucket.get(start);
    const data: Aggregate[] = [];
    for (const group of groupOrder) {
      const aggregate = present?.get(group.key);
      if (aggregate) data.push(aggregate);
      else if (zeroFill) data.push({ value: 0, count: 0, interval, sampleInterval: 1, groups: group.groups });
    }
    return { time: isoBucketTime(start), data };
  });
}

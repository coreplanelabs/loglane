// Shared bucketing contract for every metric/log series that enters the anomaly system: clock-aligned
// bucket edges, one canonical grain per window size, bucket-START labels, ISO-Z timestamps. Producers
// that bucket locally (event lists) and producers that pass a granularity to a provider API must both
// derive it from here, so all series in a check run share an x-axis and the partial-bucket trim
// behaves identically across them.

const TARGET_BUCKET_COUNT = 30;

const BUCKET_GRAINS_MS = [5 * 60_000, 15 * 60_000, 30 * 60_000, 60 * 60_000, 3 * 60 * 60_000, 6 * 60 * 60_000] as const;

// The canonical grain for a window: the smallest clock-friendly grain that keeps the bucket count
// bounded (1h → 5m, 6h → 15m, 1d → 1h).
export function bucketGrainMs(windowMs: number): number {
  for (const grain of BUCKET_GRAINS_MS) {
    if (windowMs / grain <= TARGET_BUCKET_COUNT) return grain;
  }
  return BUCKET_GRAINS_MS[BUCKET_GRAINS_MS.length - 1] as number;
}

export interface AlignedBuckets {
  grainMs: number;
  /** Clock-aligned start of the first bucket. */
  startMs: number;
  /** Number of buckets; the last one starts at floor(endMs / grain) * grain and is usually still filling. */
  count: number;
  /** Buckets start at offsetMs past each multiple of the grain rather than on it (0 when absent): a plan
   * whose buckets end exactly at the window's end sets it, so its newest bucket is whole. */
  offsetMs?: number;
}

export function alignedBuckets(windowMs: number, endMs: number, grainOverrideMs?: number): AlignedBuckets {
  const grainMs = grainOverrideMs ?? bucketGrainMs(windowMs);
  const count = Math.max(1, Math.round(windowMs / grainMs));
  const lastStart = Math.floor(endMs / grainMs) * grainMs;
  return { grainMs, startMs: lastStart - (count - 1) * grainMs, count };
}

// ISO-Z without the redundant milliseconds ("2026-07-09T17:05:00Z"), matching what provider GraphQL
const DETAIL_BUCKET_GRAINS_MS = [
  1_000,
  2_000,
  5_000,
  10_000,
  15_000,
  30_000,
  60_000,
  2 * 60_000,
  5 * 60_000,
  10 * 60_000,
  15 * 60_000,
  30 * 60_000,
  60 * 60_000,
  2 * 60 * 60_000,
  3 * 60 * 60_000,
  6 * 60 * 60_000,
  12 * 60 * 60_000,
  24 * 60 * 60_000,
] as const;

export const MIN_DETAIL_BUCKET_COUNT = 60;

// The widest clock-friendly grain that still draws at least 60 buckets, for charts a person reads
// (15m → 15s, 1h → 1m, 1d → 15m, 7d → 2h). Neighbouring grains differ by at most 2.5 times, so a
// window of one minute or more draws 60 to 150 buckets. Anomaly series keep the coarser `bucketGrainMs`.
export function detailBucketGrainMs(windowMs: number): number {
  let grain: number = DETAIL_BUCKET_GRAINS_MS[0];
  for (const candidate of DETAIL_BUCKET_GRAINS_MS) {
    if (windowMs / candidate >= MIN_DETAIL_BUCKET_COUNT) grain = candidate;
  }
  return grain;
}

// datetime dimensions return, so bucket labels are string-identical across sources.
export function isoBucketTime(ms: number): string {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

// Normalizes provider bucket timestamps to ISO-Z. Cloudflare's observability APIs return
// "YYYY-MM-DD HH:mm:ss" with no timezone (the values are UTC); anything else parseable is
// round-tripped through Date. Unparseable input is returned as-is rather than dropped.
export function toIsoZTime(time: string): string {
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(time) ? `${time.replace(" ", "T")}Z` : time;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? time : isoBucketTime(parsed);
}

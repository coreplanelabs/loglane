import { alignedBuckets, type AlignedBuckets, isoBucketTime } from "@loglane/core/bucketing";
import type { WaeExecutor } from "./engine/clients";
import { workspaceClause } from "./engine/sql";

export const INGESTION_STATS_WINDOWS = ["1d", "7d", "30d", "90d"] as const;
export type IngestionStatsWindow = (typeof INGESTION_STATS_WINDOWS)[number];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const WINDOWS: Record<IngestionStatsWindow, { windowMs: number; grainMs: number }> = {
  "1d": { windowMs: DAY_MS, grainMs: HOUR_MS },
  "7d": { windowMs: 7 * DAY_MS, grainMs: 6 * HOUR_MS },
  "30d": { windowMs: 30 * DAY_MS, grainMs: DAY_MS },
  "90d": { windowMs: 90 * DAY_MS, grainMs: DAY_MS },
};

// A custom range (dragged on a chart) gets the largest of these grains that still draws 24 buckets.
const CUSTOM_GRAINS_MS = [60_000, 5 * 60_000, 15 * 60_000, HOUR_MS, 6 * HOUR_MS, DAY_MS];
export const MAX_CUSTOM_RANGE_MS = 90 * DAY_MS;
export type IngestionStatsRange = IngestionStatsWindow | { from: number; to: number };

export function customGrainMs(rangeMs: number): number {
  let grain = CUSTOM_GRAINS_MS[0] as number;
  for (const candidate of CUSTOM_GRAINS_MS) if (rangeMs / candidate >= 24) grain = candidate;
  return grain;
}

const seconds = (ms: number): number => Math.floor(ms / 1000);
const EVENTS = "double1 * _sample_interval";

export interface IngestionPoint {
  time: string;
  requests: number;
  ingested: number;
  dropped: number;
  failed: number;
  invalidToken: number;
  invalidDataset: number;
  rateLimited: number;
}

export interface IngestionStats {
  window: IngestionStatsWindow | "custom";
  grainMs: number;
  totals: Omit<IngestionPoint, "time">;
  series: IngestionPoint[];
  tokens: Array<{ tokenId: string; ingested: number; dropped: number; failed: number; lastSeen: number | null }>;
  datasets: Array<{ dataset: string; ingested: number; lastSeen: number | null }>;
  receptors: Array<{ receptor: string; event: string; message: string; events: number; requests: number }>;
}

// The receptors write one point per batch to the receptor metrics dataset (see TelemetryReceptorsMetrics):
// index1 workspace id, blob1 event, blob2 token id, blob3 dataset, blob4 error message, blob20 receptor;
// double1 count. Every query reads one workspace's points; `endMs` bounds a custom range, a preset runs to now.
export function ingestionStatsQueries(dataset: string, workspaceId: string, plan: AlignedBuckets, endMs?: number) {
  const since = `${workspaceClause(workspaceId, "wae")} AND timestamp >= toDateTime(${seconds(plan.startMs)})${endMs === undefined ? "" : ` AND timestamp < toDateTime(${Math.ceil(endMs / 1000)})`}`;
  const grain = seconds(plan.grainMs);
  return {
    series: `SELECT floor(toUnixTimestamp(timestamp) / ${grain}) * ${grain} AS bucket,
  sumIf(_sample_interval, blob1 = 'incoming') AS requests,
  sumIf(${EVENTS}, blob1 = 'ingested') AS ingested,
  sumIf(${EVENTS}, blob1 = 'dropped') AS dropped,
  sumIf(${EVENTS}, blob1 = 'error') AS failed,
  sumIf(_sample_interval, blob1 = 'invalidToken') AS invalid_token,
  sumIf(_sample_interval, blob1 = 'invalidDataset') AS invalid_dataset,
  sumIf(_sample_interval, blob1 = 'rateLimited') AS rate_limited
FROM ${dataset}
WHERE ${since}
GROUP BY bucket
FORMAT JSON`,
    tokens: `SELECT blob2 AS token,
  sumIf(${EVENTS}, blob1 = 'ingested') AS ingested,
  sumIf(${EVENTS}, blob1 = 'dropped') AS dropped,
  sumIf(${EVENTS}, blob1 = 'error') AS failed,
  toUnixTimestamp(MAX(timestamp)) AS last_seen
FROM ${dataset}
WHERE ${since} AND blob2 != 'unknown' AND blob2 != ''
GROUP BY token
ORDER BY ingested DESC
LIMIT 100
FORMAT JSON`,
    datasets: `SELECT blob3 AS dataset, sumIf(${EVENTS}, blob1 = 'ingested') AS ingested, toUnixTimestamp(MAX(timestamp)) AS last_seen
FROM ${dataset}
WHERE ${since} AND blob1 = 'ingested' AND blob3 != ''
GROUP BY dataset
ORDER BY ingested DESC
LIMIT 100
FORMAT JSON`,
    receptors: `SELECT blob20 AS receptor, blob1 AS event, blob4 AS message, SUM(${EVENTS}) AS events, SUM(_sample_interval) AS requests
FROM ${dataset}
WHERE ${since} AND blob1 IN ('error', 'invalidToken', 'invalidDataset', 'rateLimited', 'dropped')
GROUP BY receptor, event, message
ORDER BY requests DESC
LIMIT 50
FORMAT JSON`,
  };
}

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const lastSeen = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n * 1000 : null;
};

export async function ingestionStats(wae: WaeExecutor, dataset: string, range: IngestionStatsRange, workspaceId: string, nowMs = Date.now()): Promise<IngestionStats> {
  const custom = typeof range === "object" ? range : null;
  const window = custom ? "custom" : (range as IngestionStatsWindow);
  const { windowMs, grainMs } = custom ? { windowMs: custom.to - custom.from, grainMs: customGrainMs(custom.to - custom.from) } : WINDOWS[range as IngestionStatsWindow];
  // A custom range's buckets end with the one that holds its last millisecond.
  const plan = alignedBuckets(windowMs, custom ? custom.to - 1 : nowMs, grainMs);
  const queries = ingestionStatsQueries(dataset, workspaceId, plan, custom?.to);
  const [series, tokens, datasets, receptors] = await Promise.all([
    wae.query(queries.series),
    wae.query(queries.tokens),
    wae.query(queries.datasets),
    wae.query(queries.receptors),
  ]);

  const byBucket = new Map(series.map((row) => [num(row.bucket) * 1000, row]));
  const points: IngestionPoint[] = [];
  for (let i = 0; i < plan.count; i++) {
    const start = plan.startMs + i * plan.grainMs;
    const row = byBucket.get(start) ?? {};
    points.push({
      time: isoBucketTime(start),
      requests: num(row.requests),
      ingested: num(row.ingested),
      dropped: num(row.dropped),
      failed: num(row.failed),
      invalidToken: num(row.invalid_token),
      invalidDataset: num(row.invalid_dataset),
      rateLimited: num(row.rate_limited),
    });
  }
  const totals = points.reduce(
    (acc, p) => ({
      requests: acc.requests + p.requests,
      ingested: acc.ingested + p.ingested,
      dropped: acc.dropped + p.dropped,
      failed: acc.failed + p.failed,
      invalidToken: acc.invalidToken + p.invalidToken,
      invalidDataset: acc.invalidDataset + p.invalidDataset,
      rateLimited: acc.rateLimited + p.rateLimited,
    }),
    { requests: 0, ingested: 0, dropped: 0, failed: 0, invalidToken: 0, invalidDataset: 0, rateLimited: 0 },
  );
  return {
    window,
    grainMs: plan.grainMs,
    totals,
    series: points,
    tokens: tokens.map((row) => ({
      tokenId: String(row.token),
      ingested: num(row.ingested),
      dropped: num(row.dropped),
      failed: num(row.failed),
      lastSeen: lastSeen(row.last_seen),
    })),
    datasets: datasets.map((row) => ({ dataset: String(row.dataset), ingested: num(row.ingested), lastSeen: lastSeen(row.last_seen) })),
    receptors: receptors.map((row) => ({
      receptor: String(row.receptor),
      event: String(row.event),
      message: String(row.message ?? ""),
      events: num(row.events),
      requests: num(row.requests),
    })),
  };
}

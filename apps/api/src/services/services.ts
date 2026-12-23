import type { Timeframe } from "@loglane/telemetry/query";
import { bucketStarts, trailingBucketPlan } from "../engine/buckets";
import { QueryRunner } from "../engine/clients";
import type { LakeScope } from "../engine/lake-sql";
import { toNumber } from "../engine/mapping";
import type { EngineDeps } from "../engine/run-query";
import { validateScope } from "../engine/validate";
import { FAST_PATH_COLUMNS_SINCE_MS } from "@loglane/receptors/processor/fast-path";
import { waeReaches, waeWindowStart } from "../engine/choose";
import type { WaeScope } from "../engine/wae-sql";
import { BREAKDOWN_GROUPS, type Breakdown, breakdownSql, fromWaeRow, serviceSeriesSql, serviceSummarySql, waeBreakdownSql, waeServiceSeriesSql, waeServiceSummarySql } from "./sql";

type Row = Record<string, unknown>;

// "entry": the numbers are over the service's entry spans (server or consumer, or roots when the kind
// is inferred). "all": the service had no entry span in the window, so they are over all its spans.
export type ServiceBasis = "entry" | "all";

export type ServicePoint = { time: number; requests: number; errors: number; p90: number | null };

export type ServiceSummary = {
  service: string;
  basis: ServiceBasis;
  requests: number;
  errors: number;
  errorRate: number;
  perMinute: number;
  p50: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  avg: number | null;
  lastSeenAt: number | null;
  series: ServicePoint[];
};

export type ServicesResult = { timeframe: Timeframe; bucketMs: number; services: ServiceSummary[] };

const num = (value: unknown) => toNumber(value) ?? null;
export const rate = (errors: number, requests: number) => (requests > 0 ? errors / requests : 0);
export const perMinute = (count: number, windowMs: number) => (windowMs > 0 ? count / (windowMs / 60_000) : 0);

// The services views read Analytics Engine when it holds the whole window with the span kind, route and
// target columns ingest writes since FAST_PATH_COLUMNS_SINCE_MS, and the lake otherwise.
function servicesWaeScope(deps: EngineDeps, workspaceId: string, timeframe: Timeframe, datasets?: string[]): WaeScope | null {
  const scope = { timeframe, earliestMs: deps.waeEarliestMs, now: deps.now?.() };
  if (!waeReaches(scope) || waeWindowStart(scope) < FAST_PATH_COLUMNS_SINCE_MS) return null;
  return { workspaceId, dataset: deps.waeDataset, timeframe, datasets, earliestMs: deps.waeEarliestMs };
}

export function summaryFromRows(summary: Row, seriesRows: Row[], timeframe: Timeframe, starts: number[]): ServiceSummary {
  const entry = (toNumber(summary.en) ?? 0) > 0;
  const pick = (entryColumn: string, allColumn: string, row: Row) => (entry ? row[entryColumn] : row[allColumn]);
  const requests = toNumber(pick("en", "n", summary)) ?? 0;
  const errors = toNumber(pick("eerrors", "errors", summary)) ?? 0;
  const byBucket = new Map(seriesRows.map((row) => [toNumber(row.bucket) ?? 0, row]));
  return {
    service: String(summary.service),
    basis: entry ? "entry" : "all",
    requests,
    errors,
    errorRate: rate(errors, requests),
    perMinute: perMinute(requests, timeframe.to - timeframe.from),
    p50: num(pick("ep50", "p50", summary)),
    p90: num(pick("ep90", "p90", summary)),
    p95: num(pick("ep95", "p95", summary)),
    p99: num(pick("ep99", "p99", summary)),
    avg: num(pick("eavg", "avg", summary)),
    lastSeenAt: num(summary.lastMs),
    series: starts.map((time) => {
      const row = byBucket.get(time);
      if (!row) return { time, requests: 0, errors: 0, p90: null };
      return { time, requests: toNumber(pick("en", "n", row)) ?? 0, errors: toNumber(pick("eerrors", "errors", row)) ?? 0, p90: num(pick("ep90", "p90", row)) };
    }),
  };
}

// Two queries for every service at once, on Analytics Engine or the lake: the window's statistics, then one row per bucket and service.
export async function listServices(
  deps: EngineDeps,
  workspaceId: string,
  timeframe: Timeframe,
  options: { service?: string; bucketMs?: number; datasets?: string[] } = {},
): Promise<ServicesResult> {
  validateScope({ workspaceId, timeframe });
  const runner = new QueryRunner(deps.lake, deps.wae, false);
  const scope: LakeScope = { workspaceId, timeframe, datasets: options.datasets };
  // Buckets that end at the window's end, so the newest is whole and kept (see below).
  const plan = trailingBucketPlan(timeframe, options.bucketMs ? undefined : 60, options.bucketMs);
  const wae = servicesWaeScope(deps, workspaceId, timeframe, options.datasets);
  const [summaries, series] = wae
    ? await Promise.all([
        runner.runWae(waeServiceSummarySql(wae, options.service)).then((rows) => rows.map(fromWaeRow)),
        runner.runWae(waeServiceSeriesSql(wae, plan, options.service)).then((rows) => rows.map(fromWaeRow)),
      ])
    : await Promise.all([runner.runLake(serviceSummarySql(scope, options.service)), runner.runLake(serviceSeriesSql(scope, plan, options.service))]);
  const seriesByService = new Map<string, Row[]>();
  for (const row of series) {
    const name = String(row.service);
    seriesByService.set(name, [...(seriesByService.get(name) ?? []), row]);
  }
  // Only whole buckets: a partial one's lower count reads as a drop in traffic on the sparklines and
  // charts. The buckets end at the window's end, so only the oldest can be partial: the latest traffic
  // always shows. The summary still covers the whole window.
  const whole = bucketStarts(plan).filter((start) => start >= timeframe.from && start + plan.grainMs <= timeframe.to);
  const starts = whole.length > 0 ? whole : bucketStarts(plan);
  return {
    timeframe,
    bucketMs: plan.grainMs,
    services: summaries
      .filter((row) => typeof row.service === "string" && row.service)
      .map((row) => summaryFromRows(row, seriesByService.get(String(row.service)) ?? [], timeframe, starts)),
  };
}

export type BreakdownRow = {
  groups: Record<string, string | null>;
  requests: number;
  errors: number;
  errorRate: number;
  perMinute: number;
  p50: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  avg: number | null;
};

export function breakdownRow(row: Row, breakdown: Breakdown, windowMs: number): BreakdownRow {
  const requests = toNumber(row.n) ?? 0;
  const errors = toNumber(row.errors) ?? 0;
  const groups: Record<string, string | null> = {};
  for (const group of BREAKDOWN_GROUPS[breakdown]) {
    const value = row[group.column];
    groups[group.column] = value === null || value === undefined || value === "" ? null : String(value);
  }
  return {
    groups,
    requests,
    errors,
    errorRate: rate(errors, requests),
    perMinute: perMinute(requests, windowMs),
    p50: num(row.p50),
    p90: num(row.p90),
    p95: num(row.p95),
    p99: num(row.p99),
    avg: num(row.avg),
  };
}

export async function serviceBreakdown(
  deps: EngineDeps,
  workspaceId: string,
  timeframe: Timeframe,
  service: string,
  breakdown: Breakdown,
  options: { limit?: number; datasets?: string[] } = {},
): Promise<{ breakdown: Breakdown; groupKeys: Array<{ column: string; key: string }>; rows: BreakdownRow[] }> {
  validateScope({ workspaceId, timeframe });
  const runner = new QueryRunner(deps.lake, deps.wae, false);
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 200);
  const wae = servicesWaeScope(deps, workspaceId, timeframe, options.datasets);
  const rows = wae
    ? (await runner.runWae(waeBreakdownSql(wae, service, breakdown, limit))).map(fromWaeRow)
    : await runner.runLake(breakdownSql({ workspaceId, timeframe, datasets: options.datasets }, service, breakdown, limit));
  return { breakdown, groupKeys: BREAKDOWN_GROUPS[breakdown], rows: rows.map((row) => breakdownRow(row, breakdown, timeframe.to - timeframe.from)) };
}

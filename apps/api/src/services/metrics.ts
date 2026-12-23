import { Exception } from "@loglane/core";
import type { Aggregate, CalculationResult, FilterNode, InWorkspace, Timeframe, ValueType } from "@loglane/telemetry/query";
import { type BucketRow, bucketPlan, toSeries } from "../engine/buckets";
import { QueryRunner } from "../engine/clients";
import { resolveKey } from "../engine/fields";
import { groupValue, toList, toNumber } from "../engine/mapping";
import type { EngineDeps } from "../engine/run-query";
import { validateScope } from "../engine/validate";
import { metricListSql, metricPointsSql } from "./sql";

type Row = Record<string, unknown>;

// ---------- the list of metrics ----------

export type MetricType = "gauge" | "sum" | "histogram" | "exponential_histogram" | "summary" | "unknown";
export type Temporality = "delta" | "cumulative";

export type MetricInfo = {
  name: string;
  type: MetricType;
  temporality: Temporality | null;
  monotonic: boolean | null;
  unit: string | null;
  points: number;
  lastSeenAt: number | null;
  services: string[];
};

// OTLP numbers temporality 1 for delta and 2 for cumulative; the protobuf JSON form names it.
export function parseTemporality(numeric: unknown, label: unknown): Temporality | null {
  const value = toNumber(numeric);
  if (value === 1) return "delta";
  if (value === 2) return "cumulative";
  const text = typeof label === "string" ? label.toUpperCase() : "";
  if (text.includes("DELTA")) return "delta";
  if (text.includes("CUMULATIVE")) return "cumulative";
  return null;
}

type Flags = { hasValue: boolean; hasCount: boolean; hasBuckets: boolean; hasScale: boolean; hasQuantiles: boolean; temporality: Temporality | null };

// The OTLP receiver writes each point type's own fields: `value` for gauges and sums (sums also a
// temporality), count/sum/bucketCounts.N/explicitBounds.N for histograms, `scale` for exponential
// histograms (without buckets), and quantiles.pN for summaries.
export function inferMetricType(flags: Flags): MetricType {
  if (flags.hasScale) return "exponential_histogram";
  if (flags.hasBuckets) return "histogram";
  if (flags.hasQuantiles) return "summary";
  if (flags.hasCount) return flags.temporality ? "histogram" : "summary";
  if (flags.hasValue) return flags.temporality ? "sum" : "gauge";
  return "unknown";
}

const flag = (value: unknown) => (toNumber(value) ?? 0) > 0;

export function metricsFromRows(rows: Row[]): MetricInfo[] {
  const merged = new Map<string, { flags: Flags; monotonic: boolean | null; unit: string | null; points: number; lastSeenAt: number | null; services: Set<string> }>();
  for (const row of rows) {
    const name = typeof row.metricName === "string" ? row.metricName : "";
    if (!name) continue;
    const current = merged.get(name) ?? {
      flags: { hasValue: false, hasCount: false, hasBuckets: false, hasScale: false, hasQuantiles: false, temporality: null },
      monotonic: null,
      unit: null,
      points: 0,
      lastSeenAt: null,
      services: new Set<string>(),
    };
    current.flags.hasValue ||= flag(row.hasValue);
    current.flags.hasCount ||= flag(row.hasCount);
    current.flags.hasBuckets ||= flag(row.hasBuckets);
    current.flags.hasScale ||= flag(row.hasScale);
    current.flags.hasQuantiles ||= flag(row.hasQuantiles);
    current.flags.temporality ??= parseTemporality(row.temporalityNum, row.temporalityText);
    if (row.monotonic === "true" || row.monotonic === true) current.monotonic = true;
    else if ((row.monotonic === "false" || row.monotonic === false) && current.monotonic === null) current.monotonic = false;
    if (typeof row.unit === "string" && row.unit && !current.unit) current.unit = row.unit;
    current.points += toNumber(row.n) ?? 0;
    const last = toNumber(row.lastMs);
    if (last !== undefined) current.lastSeenAt = Math.max(current.lastSeenAt ?? 0, last);
    if (typeof row.service === "string" && row.service) current.services.add(row.service);
    merged.set(name, current);
  }
  return [...merged.entries()]
    .map(([name, entry]) => ({
      name,
      type: inferMetricType(entry.flags),
      temporality: entry.flags.temporality,
      monotonic: entry.monotonic,
      unit: entry.unit,
      points: entry.points,
      lastSeenAt: entry.lastSeenAt,
      services: [...entry.services].sort(),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listMetrics(deps: EngineDeps, workspaceId: string, timeframe: Timeframe, options: { datasets?: string[] } = {}): Promise<MetricInfo[]> {
  validateScope({ workspaceId, timeframe });
  const runner = new QueryRunner(deps.lake, deps.wae, false);
  return metricsFromRows(await runner.runLake(metricListSql({ workspaceId, timeframe, datasets: options.datasets })));
}

// ---------- rate, increase and histogram percentiles, from raw points ----------

export const METRIC_MODES = ["rate", "increase", "percentile"] as const;
export type MetricMode = (typeof METRIC_MODES)[number];
export const MAX_METRIC_POINTS = 10_000;
// A histogram or summary point carries its buckets or quantiles, so fewer of them fit in one lake response.
export const MAX_HISTOGRAM_POINTS = 4_000;
const MAX_GROUPS = 10;

export type RawPoint = {
  t: number;
  series: string;
  group: string | number | boolean | null;
  value: number | null;
  start: number | null;
  cumulative: boolean;
  counts?: number[];
  bounds?: number[];
};

export type Delta = { t: number; group: RawPoint["group"]; value: number };
export type HistogramDelta = { t: number; group: RawPoint["group"]; counts: number[]; bounds: number[] };

function bySeries(points: RawPoint[]): RawPoint[][] {
  const series = new Map<string, RawPoint[]>();
  for (const point of points) series.set(point.series, [...(series.get(point.series) ?? []), point]);
  return [...series.values()].map((list) => list.sort((a, b) => a.t - b.t));
}

// A counter restarts when its value drops or its start time changes; the point after a restart
// counts from zero, as Prometheus' increase() does. The first point of a cumulative series has no
// predecessor in the window and gives no increase. A delta point is its own increase.
export function counterDeltas(points: RawPoint[]): Delta[] {
  const deltas: Delta[] = [];
  for (const series of bySeries(points)) {
    let previous: RawPoint | null = null;
    for (const point of series) {
      if (point.value === null) continue;
      if (!point.cumulative) deltas.push({ t: point.t, group: point.group, value: point.value });
      else if (previous && previous.value !== null) {
        const restarted = point.value < previous.value || (point.start !== null && previous.start !== null && point.start !== previous.start);
        deltas.push({ t: point.t, group: point.group, value: restarted ? point.value : point.value - previous.value });
      }
      previous = point;
    }
  }
  return deltas;
}

const sameBounds = (a: number[], b: number[]) => a.length === b.length && a.every((value, i) => value === b[i]);

export function histogramDeltas(points: RawPoint[]): HistogramDelta[] {
  const deltas: HistogramDelta[] = [];
  for (const series of bySeries(points)) {
    let previous: RawPoint | null = null;
    for (const point of series) {
      const counts = point.counts;
      const bounds = point.bounds ?? [];
      if (!counts?.length) continue;
      if (!point.cumulative) deltas.push({ t: point.t, group: point.group, counts, bounds });
      else if (previous?.counts && sameBounds(previous.bounds ?? [], bounds) && previous.counts.length === counts.length) {
        const before = previous.counts;
        const restarted = counts.some((count, i) => count < (before[i] ?? 0)) || (point.start !== null && previous.start !== null && point.start !== previous.start);
        deltas.push({ t: point.t, group: point.group, counts: restarted ? counts : counts.map((count, i) => count - (before[i] ?? 0)), bounds });
      }
      previous = point;
    }
  }
  return deltas;
}

// Linear interpolation inside the bucket that holds the rank, as Prometheus' histogram_quantile
// does. Bucket i holds (bounds[i-1], bounds[i]]; the last one is open above, so a rank in it
// answers the highest bound.
export function histogramQuantile(counts: number[], bounds: number[], q: number): number | null {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) return null;
  if (bounds.length === 0) return null;
  const rank = q * total;
  let seen = 0;
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i] ?? 0;
    if (seen + count >= rank && count > 0) {
      if (i >= bounds.length) return bounds[bounds.length - 1] ?? null;
      const upper = bounds[i] as number;
      const lower = i === 0 ? Math.min(0, upper) : (bounds[i - 1] as number);
      return lower + (upper - lower) * ((rank - seen) / count);
    }
    seen += count;
  }
  return bounds[bounds.length - 1] ?? null;
}

function addCounts(into: number[] | undefined, counts: number[]): number[] {
  if (!into) return [...counts];
  return into.map((count, i) => count + (counts[i] ?? 0));
}

const groupKey = (group: RawPoint["group"]) => JSON.stringify(group);

function topGroups<T extends { group: RawPoint["group"] }>(items: T[], weight: (item: T) => number): Set<string> {
  const totals = new Map<string, number>();
  for (const item of items) totals.set(groupKey(item.group), (totals.get(groupKey(item.group)) ?? 0) + weight(item));
  return new Set(
    [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_GROUPS)
      .map(([key]) => key),
  );
}

export type SeriesOptions = { timeframe: Timeframe; bucketMs?: number; groupKey?: string; groupType?: ValueType; label: string };

function groupsFor(options: SeriesOptions, group: RawPoint["group"]): Aggregate["groups"] {
  return options.groupKey ? [{ key: options.groupKey, value: groupValue(group, options.groupType ?? "string") }] : [];
}

export function counterCalculation(deltas: Delta[], mode: "rate" | "increase", options: SeriesOptions): CalculationResult {
  const plan = bucketPlan(options.timeframe, undefined, options.bucketMs);
  const windowSeconds = (options.timeframe.to - options.timeframe.from) / 1000;
  const grainSeconds = plan.grainMs / 1000;
  const keep = topGroups(deltas, (delta) => delta.value);
  const totals = new Map<string, { group: RawPoint["group"]; value: number; count: number }>();
  const buckets = new Map<string, { bucketMs: number; group: RawPoint["group"]; value: number; count: number }>();
  for (const delta of deltas) {
    const key = groupKey(delta.group);
    if (!keep.has(key)) continue;
    const total = totals.get(key) ?? { group: delta.group, value: 0, count: 0 };
    total.value += delta.value;
    total.count += 1;
    totals.set(key, total);
    const bucketMs = plan.startMs + Math.floor((delta.t - plan.startMs) / plan.grainMs) * plan.grainMs;
    const bucketKey = `${bucketMs}:${key}`;
    const bucket = buckets.get(bucketKey) ?? { bucketMs, group: delta.group, value: 0, count: 0 };
    bucket.value += delta.value;
    bucket.count += 1;
    buckets.set(bucketKey, bucket);
  }
  const scale = (value: number, seconds: number) => (mode === "rate" ? (seconds > 0 ? value / seconds : 0) : value);
  const ordered = [...totals.values()].sort((a, b) => b.value - a.value);
  const aggregates: Aggregate[] = ordered.map((total) => ({
    value: scale(total.value, windowSeconds),
    count: total.count,
    interval: windowSeconds,
    sampleInterval: 1,
    groups: groupsFor(options, total.group),
  }));
  const rows: BucketRow[] = [...buckets.values()].map((bucket) => ({
    bucketMs: bucket.bucketMs,
    groupKey: groupKey(bucket.group),
    aggregate: { value: scale(bucket.value, grainSeconds), count: bucket.count, interval: grainSeconds, sampleInterval: 1, groups: groupsFor(options, bucket.group) },
  }));
  const groupOrder = ordered.map((total) => ({ key: groupKey(total.group), groups: groupsFor(options, total.group) }));
  return { alias: `${mode}(${options.label})`, calculation: `${mode}(${options.label})`, aggregates, series: toSeries(plan, rows, groupOrder, true) };
}

export function percentileCalculations(deltas: HistogramDelta[], quantiles: number[], options: SeriesOptions): { calculations: CalculationResult[]; skipped: number } {
  const plan = bucketPlan(options.timeframe, undefined, options.bucketMs);
  const windowSeconds = (options.timeframe.to - options.timeframe.from) / 1000;
  const grainSeconds = plan.grainMs / 1000;
  // Buckets add up only under the same bounds; the bounds most points use win, and the rest are skipped.
  const boundsVotes = new Map<string, number>();
  for (const delta of deltas) boundsVotes.set(JSON.stringify(delta.bounds), (boundsVotes.get(JSON.stringify(delta.bounds)) ?? 0) + 1);
  const chosen = [...boundsVotes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const usable = deltas.filter((delta) => JSON.stringify(delta.bounds) === chosen);
  const bounds: number[] = chosen ? (JSON.parse(chosen) as number[]) : [];
  const keep = topGroups(usable, (delta) => delta.counts.reduce((sum, count) => sum + count, 0));

  const totals = new Map<string, { group: RawPoint["group"]; counts?: number[] }>();
  const buckets = new Map<string, { bucketMs: number; group: RawPoint["group"]; counts?: number[] }>();
  for (const delta of usable) {
    const key = groupKey(delta.group);
    if (!keep.has(key)) continue;
    const total = totals.get(key) ?? { group: delta.group };
    total.counts = addCounts(total.counts, delta.counts);
    totals.set(key, total);
    const bucketMs = plan.startMs + Math.floor((delta.t - plan.startMs) / plan.grainMs) * plan.grainMs;
    const bucket = buckets.get(`${bucketMs}:${key}`) ?? { bucketMs, group: delta.group };
    bucket.counts = addCounts(bucket.counts, delta.counts);
    buckets.set(`${bucketMs}:${key}`, bucket);
  }
  const sum = (counts: number[] | undefined) => (counts ?? []).reduce((total, count) => total + count, 0);
  const ordered = [...totals.values()].sort((a, b) => sum(b.counts) - sum(a.counts));
  const groupOrder = ordered.map((total) => ({ key: groupKey(total.group), groups: groupsFor(options, total.group) }));
  const calculations = quantiles.map((q) => {
    const label = `p${Math.round(q * 1000) / 10}(${options.label})`;
    const aggregates: Aggregate[] = [];
    for (const total of ordered) {
      const value = histogramQuantile(total.counts ?? [], bounds, q);
      if (value !== null) aggregates.push({ value, count: sum(total.counts), interval: windowSeconds, sampleInterval: 1, groups: groupsFor(options, total.group) });
    }
    const rows: BucketRow[] = [];
    for (const bucket of buckets.values()) {
      const value = histogramQuantile(bucket.counts ?? [], bounds, q);
      if (value !== null) {
        rows.push({
          bucketMs: bucket.bucketMs,
          groupKey: groupKey(bucket.group),
          aggregate: { value, count: sum(bucket.counts), interval: grainSeconds, sampleInterval: 1, groups: groupsFor(options, bucket.group) },
        });
      }
    }
    return { alias: label, calculation: label, aggregates, series: toSeries(plan, rows, groupOrder, false) };
  });
  return { calculations, skipped: deltas.length - usable.length };
}

// The numbered attributes `bucketCounts.N` and `explicitBounds.N` back into arrays.
export function bucketsOf(names: unknown, values: unknown): { counts: number[]; bounds: number[] } {
  const nameList = toList(names);
  const valueList = toList(values);
  const counts: number[] = [];
  const bounds: number[] = [];
  nameList.forEach((name, i) => {
    if (typeof name !== "string") return;
    const value = toNumber(valueList[i]);
    if (value === undefined) return;
    const match = /^(bucketCounts|explicitBounds)\.(\d+)$/.exec(name);
    if (!match) return;
    (match[1] === "bucketCounts" ? counts : bounds)[Number(match[2])] = value;
  });
  return { counts: Array.from(counts, (count) => count ?? 0), bounds: Array.from(bounds, (bound) => bound ?? 0) };
}

// The numbers the OTLP receiver writes for the point itself. Any other number is an attribute, such as a shard or
// a status code, and part of the series the point belongs to.
const POINT_FIELD = /^(value|count|sum|min|max|scale|zeroCount|startTime|aggregationTemporality|(bucketCounts|explicitBounds|quantiles)\..+)$/;

export function seriesOf(row: Row): string {
  const values = toList(row.numAttrValues);
  const attributes = toList(row.numAttrNames).flatMap((name, i) => (typeof name === "string" && !POINT_FIELD.test(name) ? [`${name}=${values[i]}`] : []));
  return [String(row.series ?? ""), ...attributes.sort()].join("|");
}

export function rawPoint(row: Row, options: { buckets: boolean; defaultCumulative: boolean }): RawPoint {
  const temporality = parseTemporality(row.temporalityNum, row.temporalityText);
  const point: RawPoint = {
    t: toNumber(row.tsMs) ?? 0,
    series: seriesOf(row),
    group: row.g0 === undefined || row.g0 === null || row.g0 === "" ? null : (row.g0 as string | number | boolean),
    value: toNumber(row.value) ?? null,
    start: toNumber(row.startMs) ?? null,
    cumulative: temporality ? temporality === "cumulative" : options.defaultCumulative,
  };
  if (options.buckets) Object.assign(point, bucketsOf(row.numAttrNames, row.numAttrValues));
  return point;
}

export type MetricSeriesRequest = {
  metric: string;
  timeframe: Timeframe;
  mode: MetricMode;
  field?: string;
  quantiles?: number[];
  bucketMs?: number;
  groupBy?: { value: string; type: ValueType };
  filters?: FilterNode[];
  filterCombination?: "and" | "or";
  datasets?: string[];
};

export type MetricSeriesResult = { calculations: CalculationResult[]; points: number; limit: number; truncated: boolean; skipped: number };

// Basin SQL has no window functions, so increases are worked out here from the newest points of the
// window, series by series. When the cap is hit, the chart covers only the newest stretch.
export async function metricSeries(deps: EngineDeps, request: InWorkspace<MetricSeriesRequest>): Promise<MetricSeriesResult> {
  validateScope(request);
  const field = request.field ?? (request.mode === "percentile" ? "bucketCounts.0" : "value");
  resolveKey(field, "number");
  const group = request.groupBy ? resolveKey(request.groupBy.value, request.groupBy.type) : undefined;
  const buckets = request.mode === "percentile";
  const limit = buckets || field !== "value" ? MAX_HISTOGRAM_POINTS : MAX_METRIC_POINTS;
  const quantiles = (request.quantiles?.length ? request.quantiles : [0.5, 0.95, 0.99]).filter((q) => q > 0 && q < 1).slice(0, 5);
  if (buckets && quantiles.length === 0) throw new Exception("Give quantiles between 0 and 1", 400, { quantiles: request.quantiles });
  const runner = new QueryRunner(deps.lake, deps.wae, false);
  const scope = {
    workspaceId: request.workspaceId,
    timeframe: request.timeframe,
    datasets: request.datasets,
    filters: request.filters,
    filterCombination: request.filterCombination,
  };
  const rows = await runner.runLake(metricPointsSql(scope, request.metric, field, { group, buckets, limit }));
  const points = rows.map((row) => rawPoint(row, { buckets, defaultCumulative: true }));
  const options: SeriesOptions = {
    timeframe: request.timeframe,
    bucketMs: request.bucketMs,
    groupKey: request.groupBy?.value,
    groupType: request.groupBy?.type,
    label: request.metric,
  };
  const base = { points: rows.length, limit, truncated: rows.length >= limit };
  if (buckets) {
    const { calculations, skipped } = percentileCalculations(histogramDeltas(points), quantiles, options);
    return { ...base, calculations, skipped };
  }
  const label = field === "value" ? request.metric : `${request.metric}.${field}`;
  return { ...base, calculations: [counterCalculation(counterDeltas(points), request.mode as "rate" | "increase", { ...options, label })], skipped: 0 };
}

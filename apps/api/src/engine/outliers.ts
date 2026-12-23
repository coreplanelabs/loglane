import { LAKE_COUNT, lakeCountIfSql } from "./aggregates";
import { Exception } from "@loglane/core";
import type { InWorkspace, OutlierDimension, OutliersRequest, OutliersResult, OutlierSelection, OutlierValue, TelemetryEvent, ValueType } from "@loglane/telemetry/query";
import { QueryRunner } from "./clients";
import { lakeValueSql, resolveKey, valueTypeOf } from "./fields";
import { LAKE_FROM, type LakeScope, lakeSampleSql, lakeTimeRangeSql, lakeWhere } from "./lake-sql";
import { lakeRowToEvent, toNumber } from "./mapping";
import type { EngineDeps } from "./run-query";
import { sqlNumber } from "./sql";
import { validateScope } from "./validate";

// Outliers: what sets a selection's events apart from the rest of the query's.
// The selection is a time span, optionally narrowed to a value range of a key (a box drawn on a heatmap).
// Basin SQL cannot unnest attributes into rows, so both sides are sampled (spread over their window by an
// id hash) and every field of the samples is compared here. A dimension's score is the total variation
// distance between its two value distributions: 0 when they match, 1 when they share nothing.

export const OUTLIER_SAMPLE = 1000;
export const MAX_DIMENSIONS = 150;
const TOP_VALUES = 10;
const NUMBER_BINS = 10;
// A number with more distinct values than this is binned rather than listed.
const MAX_LISTED_NUMBERS = 12;
// Fields where nearly every event has its own value (ids, timestamps, free text) say nothing about a selection.
const MAX_UNIQUE_SHARE = 0.5;
export const NONE = "(none)";
export const OTHER = "(other)";

const SKIPPED_METADATA = new Set(["id", "traceId", "spanId", "parentSpanId", "requestId", "startTime", "endTime", "truncated"]);
const SKIPPED_ATTRIBUTE = /(^|[._])(trace_?id|span_?id|parent_?span_?id|request_?id|insert_?id|id|start_?time|end_?time|timestamp|time_?unix_?nano)$/i;

type Fields = Map<string, { type: ValueType; value: string | number | boolean }>;

// The fields of an event that can describe a group of events.
export function outlierFields(event: TelemetryEvent): Fields {
  const fields: Fields = new Map();
  fields.set("dataset", { type: "string", value: event.dataset });
  for (const [name, value] of Object.entries(event.$metadata)) {
    if (SKIPPED_METADATA.has(name) || value === undefined || value === null || value === "") continue;
    if (typeof value === "number") fields.set(`$metadata.${name}`, { type: "number", value });
    else if (typeof value === "string") fields.set(`$metadata.${name}`, { type: "string", value });
  }
  for (const [name, value] of Object.entries(event.source)) {
    if (SKIPPED_ATTRIBUTE.test(name) || value === "") continue;
    fields.set(name, { type: typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "string", value });
  }
  return fields;
}

function formatNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toPrecision(3)));
}

function shares(counts: Map<string, number>, total: number): Map<string, number> {
  return new Map([...counts].map(([value, count]) => [value, total > 0 ? count / total : 0]));
}

function compareDimension(key: string, type: ValueType, selection: Array<Fields>, baseline: Array<Fields>): OutlierDimension | null {
  const read = (fields: Fields) => fields.get(key)?.value;
  const all = [...selection, ...baseline].map(read).filter((value) => value !== undefined);
  if (all.length === 0) return null;
  const distinct = new Set(all.map(String));
  let binned = false;
  let label = (value: string | number | boolean) => String(value);
  if (type === "number" && distinct.size > MAX_LISTED_NUMBERS) {
    const numbers = all as number[];
    const lo = Math.min(...numbers);
    const hi = Math.max(...numbers);
    const width = (hi - lo) / NUMBER_BINS || 1;
    binned = true;
    label = (value) => {
      const bin = Math.min(NUMBER_BINS - 1, Math.floor(((value as number) - lo) / width));
      return `${formatNumber(lo + bin * width)} – ${formatNumber(lo + (bin + 1) * width)}`;
    };
  } else if (distinct.size > MAX_UNIQUE_SHARE * all.length && distinct.size > TOP_VALUES) {
    return null;
  }
  const count = (side: Array<Fields>) => {
    const counts = new Map<string, number>();
    for (const fields of side) {
      const value = read(fields);
      const name = value === undefined ? NONE : label(value);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
  };
  const selected = count(selection);
  const rest = count(baseline);
  // The most common values on either side are listed; the rest are lumped together, so a long tail of
  // rare values does not read as a difference.
  const combined = new Map<string, number>();
  for (const [name, n] of [...selected, ...rest]) combined.set(name, (combined.get(name) ?? 0) + n);
  const top = new Set(
    [...combined]
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_VALUES)
      .map(([name]) => name),
  );
  const lump = (counts: Map<string, number>) => {
    const lumped = new Map<string, number>();
    for (const [name, n] of counts) {
      const target = top.has(name) ? name : OTHER;
      lumped.set(target, (lumped.get(target) ?? 0) + n);
    }
    return lumped;
  };
  const s = lump(selected);
  const b = lump(rest);
  const sShares = shares(s, selection.length);
  const bShares = shares(b, baseline.length);
  const names = new Set([...s.keys(), ...b.keys()]);
  let distance = 0;
  const values: OutlierValue[] = [];
  for (const name of names) {
    const selectionShare = sShares.get(name) ?? 0;
    const baselineShare = bShares.get(name) ?? 0;
    distance += Math.abs(selectionShare - baselineShare);
    values.push({ value: name, selection: s.get(name) ?? 0, baseline: b.get(name) ?? 0, selectionShare, baselineShare });
  }
  // Ranges read in order; listed values by how much of the selection they hold.
  values.sort((x, y) => {
    if (binned) return rank(x.value) - rank(y.value);
    return y.selectionShare - x.selectionShare || y.baselineShare - x.baselineShare;
  });
  return { key, type, score: distance / 2, binned, values };
}

// Ranges sort by their lower bound; (none) and (other) go last.
function rank(value: string): number {
  if (value === NONE || value === OTHER) return Number.POSITIVE_INFINITY;
  return Number.parseFloat(value);
}

// The attribute copies of a fixed field: selecting on duration says nothing new about `durationMs`.
const ALIASES: Record<string, string[]> = {
  "$metadata.duration": ["durationMs", "duration_ms", "duration"],
  "$metadata.traceDuration": ["traceDurationMs", "trace_duration_ms"],
  "$metadata.statusCode": ["http.response.status_code", "http.status_code", "statusCode"],
};

export function compareSamples(selection: TelemetryEvent[], baseline: TelemetryEvent[], exclude?: string): OutlierDimension[] {
  if (selection.length === 0 || baseline.length === 0) return [];
  const s = selection.map(outlierFields);
  const b = baseline.map(outlierFields);
  const keys = new Map<string, ValueType>();
  for (const fields of [...s, ...b]) for (const [key, field] of fields) if (!keys.has(key)) keys.set(key, field.type);
  if (exclude) for (const key of [exclude, ...(ALIASES[exclude] ?? [])]) keys.delete(key);
  const dimensions: OutlierDimension[] = [];
  for (const [key, type] of keys) {
    const dimension = compareDimension(key, type, s, b);
    if (dimension && dimension.score > 0) dimensions.push(dimension);
  }
  // Fields that split the events exactly alike (a span's name and its attribute copy) show once: the
  // fixed field, which sorts first.
  const seen = new Set<string>();
  return dimensions
    .sort((x, y) => y.score - x.score || Number(y.key.startsWith("$metadata.")) - Number(x.key.startsWith("$metadata.")) || x.key.localeCompare(y.key))
    .filter((dimension) => {
      // Alike: the same leading values and the same score, give or take sampling noise in the tail.
      const signature = JSON.stringify([dimension.score.toFixed(2), dimension.values.slice(0, 5).map((value) => value.value)]);
      if (seen.has(signature)) return false;
      seen.add(signature);
      return true;
    })
    .slice(0, MAX_DIMENSIONS);
}

// The selection as a lake condition: its time span, and the value range of its key when it has one.
export function selectionSql(selection: OutlierSelection): string {
  if (!(selection.to > selection.from)) throw new Exception("An outlier selection needs a time span", 400, { selection });
  const parts = [lakeTimeRangeSql(selection.from, selection.to)];
  if (selection.key !== undefined) {
    const resolved = resolveKey(selection.key, "number");
    const raw = lakeValueSql(resolved);
    const value = valueTypeOf(resolved) === "number" ? raw : `TRY_CAST(${raw} AS DOUBLE)`;
    if (selection.min !== undefined) parts.push(`${value} >= ${sqlNumber(selection.min)}`);
    if (selection.max !== undefined) parts.push(`${value} <= ${sqlNumber(selection.max)}`);
  }
  return `(${parts.join(" AND ")})`;
}

export async function runOutliers(deps: EngineDeps, request: InWorkspace<OutliersRequest>, sample = OUTLIER_SAMPLE): Promise<OutliersResult> {
  validateScope(request);
  const now = deps.now ?? Date.now;
  const started = now();
  const runner = new QueryRunner(deps.lake, deps.wae, false);
  const scope: LakeScope = {
    workspaceId: request.workspaceId,
    timeframe: request.timeframe,
    datasets: request.datasets,
    filters: request.filters,
    filterCombination: request.filterCombination,
    needle: request.needle,
  };
  const inside = selectionSql(request.selection);
  // A NULL value (an event without the key) is outside the selection, so it is part of the baseline.
  const outside = `NOT COALESCE(${inside}, FALSE)`;
  const [counts, selectionRows, baselineRows] = await Promise.all([
    runner.runLake(`SELECT ${LAKE_COUNT} AS "n", ${lakeCountIfSql(inside)} AS "s"\nFROM ${LAKE_FROM}\nWHERE ${lakeWhere(scope)}`),
    runner.runLake(lakeSampleSql(scope, sample, [inside])),
    runner.runLake(lakeSampleSql(scope, sample, [outside])),
  ]);
  const total = toNumber(counts[0]?.n) ?? 0;
  const selected = toNumber(counts[0]?.s) ?? 0;
  const selection = selectionRows.map(lakeRowToEvent);
  const baseline = baselineRows.map(lakeRowToEvent);
  return {
    selection: { count: selected, sampled: selection.length },
    baseline: { count: Math.max(0, total - selected), sampled: baseline.length },
    dimensions: compareSamples(selection, baseline, request.selection.key),
    statistics: { elapsed: now() - started, rows_read: runner.rowsRead, bytes_read: 0, abr_level: 1, engine: "lake" },
  };
}

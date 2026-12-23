import type { CalculationResult, Group, KeyItem, QueryResult, SeriesPoint, TelemetryEvent as QueryEvent, TraceSummary, ValueItem } from "@loglane/telemetry/query";

export type TelemetryQueryResult = QueryResult;
export type TelemetryCalculation = CalculationResult;
export type TelemetryEvent = QueryEvent;
export type TelemetryTrace = TraceSummary;
export type TelemetrySeriesPoint = SeriesPoint;
export type TelemetryGroup = Group;
export type TelemetryKeyItem = KeyItem;
export type TelemetryValueItem = ValueItem;

// One bar series of a category chart: a label on the x axis and a value per bar.
export interface CategorySeries {
  name: string;
  data: Array<{ x: string; y: number }>;
}

// A calculation as the line chart draws it: every aggregate keyed by its group names.
export interface ChartAggregate {
  value: number;
  count: number;
  groups: TelemetryGroup[];
  groupKey: string;
}
export interface ChartCalculation {
  alias: string;
  calculation: string;
  aggregates: ChartAggregate[];
  series: Array<{ time: string; data: ChartAggregate[] }>;
}

import { wallTime, zoneOffsetMs } from "~/utils/timezone";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The date and the clock time in the zone the page shows (utils/timezone.ts): "Dec 7", "13:36:23". The month
// is spelled out rather than through Intl, whose date wording differs between ICU builds.
export function zonedDay(ms: number): string {
  const wall = wallTime(ms);
  return `${MONTHS[wall.month - 1]} ${wall.day}`;
}

export function zonedTime(ms: number): string {
  const wall = wallTime(ms);
  return `${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}:${String(wall.second).padStart(2, "0")}`;
}

// A time axis's ticks: at round times (whole days, 6 hours, 15 minutes…), no more than `maxTicks` of them,
// so labels never overlap and read as times people use, whatever the buckets' own alignment.
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TICK_STEPS = [
  SECOND,
  5 * SECOND,
  15 * SECOND,
  30 * SECOND,
  MINUTE,
  5 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY,
  14 * DAY,
  30 * DAY,
];
export function timeTicks(from: number, to: number, maxTicks: number): { values: number[]; stepMs: number } {
  const spanMs = to - from;
  if (!(spanMs > 0) || maxTicks < 1) return { values: [], stepMs: 0 };
  const stepMs = TICK_STEPS.find((step) => spanMs / step <= maxTicks) ?? Math.ceil(spanMs / maxTicks / DAY) * DAY;
  // Round in the zone's clock, so day ticks land on its midnights and hour ticks on its hours.
  const offset = zoneOffsetMs(from);
  const values: number[] = [];
  for (let tick = Math.ceil((from + offset) / stepMs) * stepMs - offset; tick <= to; tick += stepMs) values.push(tick);
  return { values, stepMs };
}
// A tick's label: the date for ticks a day or more apart, else the time, with the date at midnight when
// the axis spans days ("Dec 4", "06:00", "12:00", "18:00", "Dec 5").
export function timeTickLabel(ms: number, stepMs: number, spanMs: number): string {
  if (stepMs >= DAY) return zonedDay(ms);
  const time = stepMs < MINUTE ? zonedTime(ms) : zonedTime(ms).slice(0, 5);
  if (spanMs <= DAY) return time;
  const wall = wallTime(ms);
  return wall.hour === 0 && wall.minute === 0 ? zonedDay(ms) : time;
}

const ERROR_LEVELS = new Set(["error", "fatal", "critical"]);

export const groupSignature = (groups: TelemetryGroup[]) => JSON.stringify(groups.map((group) => group.value));

export function groupLabel(groups: TelemetryGroup[]): string {
  return groups.length
    ? groups.map((group) => (group.value === null || group.value === undefined || group.value === "" ? "(none)" : String(group.value))).join(" · ")
    : "All events";
}

// The shared line chart keys a series by its group values and needs a groupKey only for a series
// without groups, so the group names stand in for it.
export function toChartCalculations(calculations: TelemetryCalculation[]): ChartCalculation[] {
  const withKey = (aggregate: TelemetryCalculation["aggregates"][number]) => ({
    value: aggregate.value,
    count: aggregate.count,
    groups: aggregate.groups,
    groupKey: aggregate.groups.map((group) => group.key).join(","),
  });
  return calculations.map((calculation) => ({
    alias: calculation.alias,
    calculation: calculation.calculation,
    aggregates: calculation.aggregates.map(withKey),
    series: calculation.series.map((point) => ({ time: point.time, data: point.data.map(withKey) })),
  }));
}

// Several calculations of one field (the percentiles of a histogram) drawn as one, with the calculation
// as the first group: each gets its own colour and a short label, instead of the dashed lines of a
// comparison. `label` names a calculation from its alias, e.g. "p95(duration)" -> "p95".
export function calculationsAsGroups(calculations: ChartCalculation[], label: (alias: string) => string): ChartCalculation[] {
  if (calculations.length < 2) return calculations;
  const regroup = (name: string) => (aggregate: ChartCalculation["aggregates"][number]) => ({
    ...aggregate,
    groups: [{ key: "calculation", value: name }, ...aggregate.groups],
    groupKey: ["calculation", aggregate.groupKey].filter(Boolean).join(","),
  });
  const series = new Map<string, ChartCalculation["series"][number]>();
  const aggregates: ChartCalculation["aggregates"] = [];
  for (const calculation of calculations) {
    const relabel = regroup(label(calculation.alias));
    aggregates.push(...calculation.aggregates.map(relabel));
    for (const point of calculation.series) {
      const merged = series.get(point.time) ?? { time: point.time, data: [] };
      merged.data.push(...point.data.map(relabel));
      series.set(point.time, merged);
    }
  }
  const first = calculations[0] as ChartCalculation;
  return [{ alias: first.alias, calculation: first.calculation, aggregates, series: [...series.values()].sort((a, b) => a.time.localeCompare(b.time)) }];
}

export interface AggregateRow {
  id: string;
  label: string;
  groups: TelemetryGroup[];
  values: Array<number | undefined>;
}

// One row per group that any calculation returned, in the order the first calculation ranked them, with
// each calculation's value for that group.
// What a table row needs of a calculation: a chart's regrouped calculations fit as well as the engine's.
export type TabularCalculation = { alias: string; aggregates: Array<{ value: number; groups: TelemetryGroup[] }> };

export function aggregateRows<T extends TabularCalculation>(calculations: T[]): AggregateRow[] {
  const rows = new Map<string, AggregateRow>();
  calculations.forEach((calculation, index) => {
    for (const aggregate of calculation.aggregates) {
      const id = groupSignature(aggregate.groups);
      let row = rows.get(id);
      if (!row) {
        row = { id, label: groupLabel(aggregate.groups), groups: aggregate.groups, values: calculations.map(() => undefined) };
        rows.set(id, row);
      }
      row.values[index] = aggregate.value;
    }
  });
  return [...rows.values()];
}

export function bucketLabel(iso: string, spanMs: number, grainMs?: number): string {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return iso;
  // Seconds when the range is short enough for them to tell ticks apart, or when buckets are narrower than
  // a minute: bar charts key their bars on the label, so two buckets must never share one.
  const seconds = spanMs <= 600_000 || (grainMs !== undefined && grainMs % 60_000 !== 0);
  const time = seconds ? zonedTime(ms) : zonedTime(ms).slice(0, 5);
  return spanMs <= 86_400_000 ? time : `${zonedDay(ms)} ${time}`;
}

export function countSeries(series: TelemetrySeriesPoint[], spanMs: number): CategorySeries[] {
  const [first, second] = series;
  const grain = first && second ? new Date(second.time).getTime() - new Date(first.time).getTime() : undefined;
  return [
    {
      name: "Count",
      data: series.map((point) => ({ x: bucketLabel(point.time, spanMs, grain), y: point.data.reduce((sum, aggregate) => sum + aggregate.value, 0) })),
    },
  ];
}

// Bars over time: the first calculation per time bucket, one stacked segment per group. The groups that weigh most
// over the window keep their own segment and the rest add up as Other, so a widget stays readable.
export const STACKED_GROUPS = 8;
export function stackedSeries(calculations: TelemetryCalculation[]): { series: CategorySeries[]; times: number[]; bucketMs: number | undefined } {
  const first = calculations[0];
  if (!first) return { series: [], times: [], bucketMs: undefined };
  const signature = (groups: TelemetryGroup[]) => JSON.stringify(groups.map((group) => group.value));
  const label = (groups: TelemetryGroup[]) => groups.map((group) => String(group.value)).join(", ") || first.alias;
  const kept = first.aggregates.slice(0, STACKED_GROUPS);
  const keptKeys = new Set(kept.map((aggregate) => signature(aggregate.groups)));
  const times = first.series.map((point) => new Date(point.time).getTime());
  const [start, next] = times;
  const bucketMs = start !== undefined && next !== undefined ? next - start : undefined;
  const spanMs = times.length ? (times.at(-1) ?? 0) - (start ?? 0) + (bucketMs ?? 0) : 0;
  const x = (time: string) => bucketLabel(time, spanMs, bucketMs);
  const series: CategorySeries[] = kept.map((aggregate) => {
    const key = signature(aggregate.groups);
    return { name: label(aggregate.groups), data: first.series.map((point) => ({ x: x(point.time), y: point.data.find((entry) => signature(entry.groups) === key)?.value ?? 0 })) };
  });
  const other = first.series.map((point) => ({
    x: x(point.time),
    y: point.data.filter((entry) => !keptKeys.has(signature(entry.groups))).reduce((sum, entry) => sum + entry.value, 0),
  }));
  if (other.some((entry) => entry.y > 0)) series.push({ name: "Other", data: other });
  return { series, times, bucketMs };
}

export function eventFailed(event: TelemetryEvent): boolean {
  const meta = event.$metadata;
  // Ingest decides it; events stored before the isError column are worked out the same way here.
  if (meta.isError !== undefined) return meta.isError;
  return !!meta.error || ERROR_LEVELS.has(meta.level?.toLowerCase() ?? "") || (meta.statusCode ?? 0) >= 500;
}

export interface InvocationRow {
  requestId: string;
  timestamp: number;
  service: string;
  entry: string;
  events: TelemetryEvent[];
  duration: number | undefined;
  statusCode: number | undefined;
  failed: boolean;
}

function invocationDuration(events: TelemetryEvent[]): number | undefined {
  const durations = events.map((event) => event.$metadata.duration).filter((value): value is number => typeof value === "number");
  if (durations.length) return Math.max(...durations);
  const starts = events.map((event) => event.$metadata.startTime ?? event.timestamp);
  const ends = events.map((event) => event.$metadata.endTime ?? event.timestamp);
  const span = Math.max(...ends) - Math.min(...starts);
  return events.length > 1 && span > 0 ? span : undefined;
}

export function invocationRows(invocations: Record<string, TelemetryEvent[]>): InvocationRow[] {
  return Object.entries(invocations)
    .filter(([, events]) => events.length > 0)
    .map(([requestId, events]) => {
      const ordered = [...events].sort((a, b) => a.timestamp - b.timestamp);
      const first = ordered[0]!;
      const statusCode = ordered.map((event) => event.$metadata.statusCode).find((value): value is number => typeof value === "number");
      return {
        requestId,
        timestamp: first.timestamp,
        service: ordered.find((event) => event.$metadata.service)?.$metadata.service ?? first.dataset,
        entry: ordered.map((event) => event.$metadata.transactionName ?? event.$metadata.path ?? event.$metadata.url).find(Boolean) ?? "",
        events: ordered,
        duration: invocationDuration(ordered),
        statusCode,
        failed: ordered.some(eventFailed),
      };
    })
    .sort((a, b) => b.timestamp - a.timestamp);
}

export function columnMax(values: Array<number | undefined>): number {
  return values.reduce<number>((max, value) => (typeof value === "number" && value > max ? value : max), 0);
}

export interface TracePoint {
  x: number;
  y: number;
  failed: boolean;
  traceId: string;
  /** What the hover card names the trace by, and says about it. */
  entry?: string;
  services?: string[];
  spans?: number;
  error?: string;
}

export function tracePoints(traces: TelemetryTrace[]): TracePoint[] {
  return traces.map((trace) => ({
    x: trace.traceStartMs,
    y: trace.traceDurationMs,
    failed: trace.errors.length > 0,
    traceId: trace.traceId,
    entry: traceEntry(trace),
    services: trace.service,
    spans: trace.spans,
    error: trace.errors[0],
  }));
}

export function traceEntry(trace: TelemetryTrace): string {
  return trace.rootTransactionName || trace.rootSpanName || trace.service[0] || trace.traceId;
}

export type SummaryPill = { kind: "service" | "level" | "duration" | "status" | "method"; text: string };

export interface EventSummary {
  pills: SummaryPill[];
  text: string;
}

function firstSourceText(source: TelemetryEvent["source"]): string {
  for (const value of Object.values(source)) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

export function eventSummary(event: TelemetryEvent): EventSummary {
  const meta = event.$metadata;
  const pills: SummaryPill[] = [];
  if (meta.service) pills.push({ kind: "service", text: meta.service });
  if (meta.level) pills.push({ kind: "level", text: meta.level });
  if (meta.method) pills.push({ kind: "method", text: meta.method.toUpperCase() });
  if (typeof meta.statusCode === "number") pills.push({ kind: "status", text: String(meta.statusCode) });
  if (typeof meta.duration === "number") pills.push({ kind: "duration", text: formatDuration(meta.duration) });
  const text = meta.message || meta.error || meta.spanName || meta.path || firstSourceText(event.source);
  return { pills, text };
}

// The full event as one object, the way it reads when opened: the source attributes, then the fixed fields.
export function eventDocument(event: TelemetryEvent): Record<string, unknown> {
  return { ...event.source, $metadata: event.$metadata, dataset: event.dataset, timestamp: new Date(event.timestamp).toISOString() };
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return "-";
  if (ms < 1) return `${Number(ms.toFixed(2))} ms`;
  if (ms < 1000) return `${Number(ms.toFixed(1))} ms`;
  if (ms < 60_000) return `${Number((ms / 1000).toFixed(2))} s`;
  return `${Number((ms / 60_000).toFixed(1))} min`;
}

export function formatRows(rows: number): string {
  if (rows < 1000) return String(rows);
  if (rows < 1_000_000) return `${Number((rows / 1000).toFixed(1))}k`;
  return `${Number((rows / 1_000_000).toFixed(1))}M`;
}

// A y-axis title from a calculation's alias: "count", "p95($metadata.duration)" -> "p95(duration) (ms)".
// The `$metadata.` and `$span.` prefixes are dropped; durations are in milliseconds.
export function axisCalculationLabel(alias: string): string {
  const label = alias.replace(/\$(?:metadata|span)\./g, "");
  return /\(duration\)$/.test(label) && !/^(count|uniq)\(/.test(label) ? `${label} (ms)` : label;
}

export function formatTimestamp(ms: number): string {
  return `${zonedDay(ms)}, ${zonedTime(ms)}`;
}

export function formatValue(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "-";
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

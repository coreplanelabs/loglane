import type { PlotRect } from "~/utils/chart-brush";
import type { ExplorerQuery, Filter } from "~/utils/telemetry/query";
import type { TelemetryGroup } from "~/utils/telemetry/results";

// A click on a chart: the bucket under it, the line or bar segment nearest it, and what the chart's menu
// does with them (the events or a trace of that bucket and group, a narrower window, a marker, the value).

export interface ChartPoint {
  /** Where the menu opens, in viewport pixels. */
  clientX: number;
  clientY: number;
  /** The bucket's start and width. */
  time: number;
  grainMs: number;
  /** The clicked line or segment: its name, colour, value and groups. */
  label: string | null;
  color: string | null;
  value: number | null;
  groups: TelemetryGroup[];
}

// The index of the bucket nearest `x` (pixels from the chart's left edge) on a time axis from domain[0] to domain[1].
export function nearestTimeIndex(x: number, plot: PlotRect, domain: [number, number], times: number[]): number {
  if (times.length === 0 || plot.width <= 0) return -1;
  const at = domain[0] + ((x - plot.left) / plot.width) * (domain[1] - domain[0]);
  let best = 0;
  for (let index = 1; index < times.length; index++) {
    if (Math.abs((times[index] as number) - at) < Math.abs((times[best] as number) - at)) best = index;
  }
  return best;
}

// The value under `y` (pixels from the chart's top edge) on an axis from yDomain[0] (bottom) to yDomain[1] (top).
export function valueAtY(y: number, plot: PlotRect, yDomain: [number, number]): number {
  if (plot.height <= 0) return yDomain[0];
  return yDomain[1] - ((y - plot.top) / plot.height) * (yDomain[1] - yDomain[0]);
}

// The line whose value at a bucket is nearest the clicked value; -1 when there are none.
export function nearestValueIndex(values: Array<number | undefined>, target: number): number {
  let best = -1;
  values.forEach((value, index) => {
    if (value === undefined || !Number.isFinite(value)) return;
    if (best === -1 || Math.abs(value - target) < Math.abs((values[best] as number) - target)) best = index;
  });
  return best;
}

// The line under the pointer: the one whose drawn path passes within `tolerance` pixels of it, nearest
// first; -1 when the pointer is on no line. Distances are to the straight segments between buckets, in
// pixels, so a steep spike counts as much as a flat stretch.
export function lineUnderPointer(
  x: number,
  y: number,
  plot: PlotRect,
  domain: [number, number],
  yDomain: [number, number],
  times: number[],
  series: Array<Array<number | undefined>>,
  tolerance = 5,
): number {
  if (times.length === 0 || plot.width <= 0 || plot.height <= 0 || domain[1] <= domain[0] || yDomain[1] <= yDomain[0]) return -1;
  const px = (time: number) => plot.left + ((time - domain[0]) / (domain[1] - domain[0])) * plot.width;
  const py = (value: number) => plot.top + (1 - (value - yDomain[0]) / (yDomain[1] - yDomain[0])) * plot.height;
  // Only the segments near the pointer's time: the buckets around it.
  const at = domain[0] + ((x - plot.left) / plot.width) * (domain[1] - domain[0]);
  let after = times.findIndex((time) => time >= at);
  if (after === -1) after = times.length - 1;
  const from = Math.max(0, after - 2);
  const to = Math.min(times.length - 1, after + 1);
  let best = -1;
  let bestDistance = tolerance;
  series.forEach((values, line) => {
    for (let index = from; index <= to; index++) {
      const a = values[index];
      if (a === undefined || !Number.isFinite(a)) continue;
      const ax = px(times[index] as number);
      const ay = py(a);
      const b = index < to ? values[index + 1] : undefined;
      const distance = b === undefined || !Number.isFinite(b) ? Math.hypot(x - ax, y - ay) : segmentDistance(x, y, ax, ay, px(times[index + 1] as number), py(b));
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = line;
      }
    }
  });
  return best;
}

function segmentDistance(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

// The stacked segment a value falls in: the first whose running total reaches it, else the top one.
export function stackedSegmentIndex(values: number[], target: number): number {
  let total = 0;
  for (let index = 0; index < values.length; index++) {
    total += values[index] ?? 0;
    if (target <= total) return index;
  }
  return values.length - 1;
}

// The bucket's events (or traces): the chart's query over that bucket, narrowed to the clicked group by
// an equality on each group-by key (a missing value as "does not exist"). Under "match any" filters an
// added condition would widen the match instead, so the group is left out there.
export function pointQuery(query: ExplorerQuery, point: Pick<ChartPoint, "time" | "grainMs" | "groups">, view: ExplorerQuery["view"]): ExplorerQuery {
  const keys = new Map(query.groupBys.map((groupBy) => [groupBy.value, groupBy.type]));
  const narrow = query.filterCombination === "and" || query.filters.length <= 1;
  const groupFilters: Filter[] = narrow
    ? point.groups
        .filter((group) => keys.has(group.key))
        .map((group): Filter => {
          const type = keys.get(group.key) ?? "string";
          const value = group.value as unknown;
          return value === null || value === undefined || value === ""
            ? { key: group.key, type, operation: "is_null" }
            : { key: group.key, type, operation: "eq", value: String(value) };
        })
    : [];
  return {
    ...query,
    view,
    range: { kind: "absolute", from: point.time, to: point.time + Math.max(1, point.grainMs) },
    filters: [...query.filters, ...groupFilters],
    filterCombination: narrow ? "and" : query.filterCombination,
    groupBys: view === "calculations" ? query.groupBys : [],
    bucketMs: undefined,
  };
}

// The window "Zoom in" moves to: a dozen buckets around the clicked one, or a quarter of the chart when
// that is not narrower, kept inside what the chart shows.
export function zoomWindow(time: number, grainMs: number, domain: [number, number]): [number, number] | null {
  const span = domain[1] - domain[0];
  if (!(span > 0)) return null;
  const width = Math.min(12 * grainMs, span / 4);
  if (!(width > 0)) return null;
  const center = time + grainMs / 2;
  let from = center - width / 2;
  let to = center + width / 2;
  if (from < domain[0]) [from, to] = [domain[0], domain[0] + width];
  if (to > domain[1]) [from, to] = [domain[1] - width, domain[1]];
  return [Math.round(from), Math.round(to)];
}

// "1 min", "30 sec", "2 hr", "1 day": a bucket's width as the menu's header says it.
export function grainLabel(ms: number): string {
  if (ms >= 86_400_000 && ms % 86_400_000 === 0) return `${ms / 86_400_000} day${ms === 86_400_000 ? "" : "s"}`;
  if (ms >= 3_600_000 && ms % 3_600_000 === 0) return `${ms / 3_600_000} hr`;
  if (ms >= 60_000 && ms % 60_000 === 0) return `${ms / 60_000} min`;
  return `${Math.max(1, Math.round(ms / 1000))} sec`;
}

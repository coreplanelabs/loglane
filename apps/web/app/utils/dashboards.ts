import type { TelemetryCalculation } from "~/utils/telemetry/results";
import { calculationAlias, type ExplorerQuery, MAX_RANGE_MS, type TimeRange } from "~/utils/telemetry/query";
import { VIEW_LABELS } from "~/utils/telemetry/labels";
import { CHART_TYPES, type WidgetDraft, type WidgetType, type WidgetWidth } from "~/utils/api-types";

// A widget's chart, in pixels; every widget on a dashboard is the same height around it (h-[26rem]: header,
// a legend and the chart, or a scrolling table).
export const WIDGET_CHART_HEIGHT = 260;

export const WIDGET_TYPE_LABELS: Record<WidgetType, string> = {
  timeseries: "Line chart",
  stacked: "Bars over time",
  bar: "Bars by group",
  statistic: "Big number",
  table: "Table",
  heatmap: "Heatmap",
  list: "List",
};

// How many rows a list widget asks for and shows: its latest ones; Open in Explorer has the rest.
export const LIST_WIDGET_ROWS = 25;
export const WIDGET_WIDTH_LABELS: Record<WidgetWidth, string> = { 4: "Third", 6: "Half", 12: "Full width" };

// Tailwind needs these class names written out in full to keep them.
export const WIDGET_SPAN_CLASS: Record<WidgetWidth, string> = { 4: "lg:col-span-4", 6: "lg:col-span-6", 12: "lg:col-span-12" };

// A complete calculation query draws as a chart; any other view shows as a list of its latest rows.
export { canPinToDashboard } from "~/utils/telemetry/query";

// A widget's title when nobody named it: the saved query's name, else what it calculates (or, for a
// list, the view it lists).
export function defaultWidgetTitle(query: ExplorerQuery, savedName?: string | null): string {
  const fallback = query.view === "calculations" ? query.calculations.map(calculationAlias).join(", ") : VIEW_LABELS[query.view];
  return (savedName?.trim() || fallback || "Untitled").slice(0, 120);
}

// A heatmap needs a heatmap calculation to draw.
export const hasHeatmap = (query: ExplorerQuery) => query.view === "calculations" && query.calculations.some((calculation) => calculation.operator === "heatmap");

// The charts a query can be drawn as: Heatmap only when it calculates one.
export function chartTypesFor(query: ExplorerQuery): WidgetType[] {
  return CHART_TYPES.filter((type) => type !== "heatmap" || hasHeatmap(query));
}

// A list and a heatmap take the full width; a grouped query reads best as bars per group, an ungrouped one as a line.
export function suggestWidget(query: ExplorerQuery): { type: WidgetType; width: WidgetWidth } {
  if (query.view !== "calculations") return { type: "list", width: 12 };
  if (hasHeatmap(query)) return { type: "heatmap", width: 12 };
  return query.groupBys.length > 0 ? { type: "bar", width: 6 } : { type: "timeseries", width: 6 };
}

// The big number: the first calculation's value for the whole window (or for its top group, named), and its series.
export function statisticOf(calculations: TelemetryCalculation[]): { value: number | undefined; label: string | null; alias: string; series: number[] } {
  const first = calculations[0];
  if (!first) return { value: undefined, label: null, alias: "", series: [] };
  const top = first.aggregates[0];
  const label = top?.groups.length ? top.groups.map((group) => String(group.value)).join(", ") : null;
  const signature = top ? JSON.stringify(top.groups.map((group) => group.value)) : "";
  const series = first.series.map((point) => point.data.find((aggregate) => JSON.stringify(aggregate.groups.map((group) => group.value)) === signature)?.value ?? 0);
  return { value: top?.value, label, alias: first.alias, series };
}

export function moveWidget<T>(widgets: T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (index < 0 || index >= widgets.length || target < 0 || target >= widgets.length) return widgets;
  const next = [...widgets];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved as T);
  return next;
}

// A new widget takes a copy of the query; it keeps it even if the saved query changes or goes.
export function newWidget(query: ExplorerQuery, savedName?: string | null): WidgetDraft {
  return { title: defaultWidgetTitle(query, savedName), query: JSON.parse(JSON.stringify(query)) as ExplorerQuery, ...suggestWidget(query) };
}

// The dashboard's range lives in the URL so a link opens on the same window: `last=<ms>` or `from=&to=`.
export function rangeFromRouteQuery(query: Record<string, unknown>, fallback: TimeRange): TimeRange {
  const num = (value: unknown) => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : undefined);
  const last = num(query.last);
  if (last && last > 0) return { kind: "relative", ms: Math.min(last, MAX_RANGE_MS) };
  const from = num(query.from);
  const to = num(query.to);
  if (from !== undefined && to !== undefined && from < to) return { kind: "absolute", from: Math.max(from, to - MAX_RANGE_MS), to };
  return fallback;
}

export function rangeToRouteQuery(range: TimeRange): Record<string, string> {
  return range.kind === "relative" ? { last: String(range.ms) } : { from: String(range.from), to: String(range.to) };
}

// Runs at most `limit` tasks at once, in the order they were queued. A dashboard's widgets share one,
// so twenty widgets do not send twenty lake queries at the same moment.
export function createLimiter(limit: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if (active >= limit) return;
    const start = queue.shift();
    if (start) start();
  };
  return <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        active += 1;
        task()
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            next();
          });
      });
      next();
    });
}

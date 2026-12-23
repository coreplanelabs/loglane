<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
// A vertical stacked bar chart over category labels, without the horizontal layout, which the telemetry
// views do not use. With `times` and `bucketMs` the categories are time buckets: a drag zooms the page's
// range and `markers` are drawn where they fall among the bars.
import { StackedBar } from "@unovis/ts";
import { VisAxis, VisStackedBar, VisTooltip, VisXYContainer } from "@unovis/vue";
import { computed, ref } from "vue";
import ChartBrush from "~/components/charts/ChartBrush.vue";
import ChartCard from "~/components/charts/ChartCard.vue";
import ChartMarkers from "~/components/charts/ChartMarkers.vue";
import ChartPointMenu from "~/components/charts/ChartPointMenu.vue";
import { type ChartPoint, stackedSegmentIndex, valueAtY } from "~/utils/chart-point";
import { useChartZoom } from "~/composables/useChartZoom";
import { bucketRangeFromDrag, type PlotRect, plotFromRender, type Spacing, samePlot } from "~/utils/chart-brush";
import { useChartPalette } from "~/composables/useChartPalette";
import { chartTooltipHtml, dimColor, formatChartValue, thinnedTickIndexes } from "~/utils/chartPalette";
import { shareSeriesHighlight } from "~/composables/useSeriesHighlight";
import { barExportSeries, type ChartExportData } from "~/utils/chart-share";
import { type Marker, placeMarkersOnBuckets } from "~/utils/markers-types";
import { type ExplorerQuery, resolveTimeframe } from "~/utils/telemetry/query";
import type { CategorySeries } from "~/utils/telemetry/results";

const { color: paletteColor } = useChartPalette();

const props = withDefaults(
  defineProps<{
    title: string;
    description?: string;
    unit?: string;
    xAxisLabel?: string;
    yAxisLabel?: string;
    series: CategorySeries[];
    colors?: string[];
    height?: number;
    expandable?: boolean;
    /** The start of each category's bucket (Unix ms) and the buckets' width: with them, a drag zooms the page's range. */
    times?: number[];
    bucketMs?: number;
    markers?: Marker[];
    /** The query behind the bars (with its range): Copy link then reopens the chart on /chart. */
    shareQuery?: ExplorerQuery;
    /** The chart's name in shared links and files; defaults to `title`. */
    shareTitle?: string;
    /** No frame of its own, for bars inside another panel. */
    bare?: boolean;
    /** Hide the share menu (public share pages). */
    noShare?: boolean;
    /** Take the height the parent gives, instead of `height`. */
    fill?: boolean;
  }>(),
  {
    height: 300,
    expandable: false,
    xAxisLabel: undefined,
    yAxisLabel: "",
    markers: () => [],
    shareQuery: undefined,
    shareTitle: undefined,
    bare: false,
    noShare: false,
    fill: false,
  },
);

interface BarRow {
  label: string;
  values: number[];
}

const seriesColor = (index: number) => props.colors?.[index] ?? paletteColor(index);

const categories = computed(() => {
  const labels: string[] = [];
  for (const s of props.series) for (const point of s.data) if (!labels.includes(point.x)) labels.push(point.x);
  return labels;
});

const rows = computed<BarRow[]>(() => categories.value.map((label) => ({ label, values: props.series.map((s) => s.data.find((point) => point.x === label)?.y ?? 0) })));

const x = (_: BarRow, i: number) => i;

// Click and drag across bars zooms the page's range to the buckets it covers.
const zoom = useChartZoom();
const canZoom = computed(() => !!zoom && !!props.times && props.times.length === categories.value.length && !!props.bucketMs);
const padding = computed(() => ({ top: 8, right: 12, left: Math.ceil(longestLabelPx() / 2) }));
const plot = ref<PlotRect>({ left: 0, top: 0, width: 0, height: 0 });
function onRenderComplete(_svg: SVGSVGElement, margin: Spacing, bleed: Spacing, _cw: number, _ch: number, width: number, height: number) {
  const next = plotFromRender(margin, bleed, width, height, padding.value);
  if (!samePlot(next, plot.value)) plot.value = next;
}
function onBrush(x0: number, x1: number) {
  if (!canZoom.value || !props.times || !props.bucketMs) return;
  const range = bucketRangeFromDrag(x0, x1, plot.value, props.times, props.bucketMs);
  if (range && zoom) zoom(range[0], range[1]);
}
// Markers need each bar's bucket, as zooming does.
const placed = computed(() => {
  if (!props.times || props.times.length !== categories.value.length || !props.bucketMs || props.markers.length === 0) return [];
  return placeMarkersOnBuckets(props.markers, props.times, props.bucketMs, plot.value.left, plot.value.width);
});
const markersShown = defineModel<boolean>("markersShown", { default: true });

// The value axis runs from zero to the tallest stack, pinned so a click's height maps to a segment.
const yDomain = computed<[number, number]>(() => [0, Math.max(1, ...rows.value.map((row) => row.values.reduce((sum, value) => sum + value, 0)))]);
// A click on a bar's column opens the chart's menu on that bucket and the segment under it (the stack's
// total when there is one series). It needs the buckets' times.
const hasTimes = computed(() => !!props.times && props.times.length === categories.value.length && !!props.bucketMs);
const timeDomain = computed<[number, number] | undefined>(() => {
  const first = props.times?.[0];
  const last = props.times?.at(-1);
  return hasTimes.value && first !== undefined && last !== undefined ? [first, last + (props.bucketMs ?? 0)] : undefined;
});
const point = ref<ChartPoint | null>(null);
function onPoint(clickX: number, clickY: number, clientX: number, clientY: number) {
  if (!hasTimes.value || !props.times || plot.value.width <= 0) return;
  const index = Math.min(rows.value.length - 1, Math.max(0, Math.floor(((clickX - plot.value.left) / plot.value.width) * rows.value.length)));
  const row = rows.value[index];
  const time = props.times[index];
  if (!row || time === undefined) return;
  const segment = props.series.length > 1 ? stackedSegmentIndex(row.values, valueAtY(clickY, plot.value, yDomain.value)) : 0;
  point.value = {
    clientX,
    clientY,
    time,
    grainMs: props.bucketMs ?? 60_000,
    label: props.series[segment]?.name ?? null,
    color: seriesColor(segment),
    value: row.values[segment] ?? null,
    groups: [],
  };
}

// The bars as drawn, for the Share menu's JSON. The window is the buckets' when the bars are buckets,
// else the query's.
function shareData(): ChartExportData {
  const times = props.times;
  const first = times?.[0];
  const last = times?.at(-1);
  const window =
    first !== undefined && last !== undefined
      ? { from: first, to: last + (props.bucketMs ?? 0) }
      : props.shareQuery
        ? resolveTimeframe(props.shareQuery.range, Date.now())
        : { from: Date.now(), to: Date.now() };
  return { kind: "bars", ...window, series: barExportSeries(props.series, categories.value, times) };
}
defineExpose({ shareData });
// The segment under the pointer: its series lights up and the others fade, in the bars, the tooltip and
// the legend.
const highlight = shareSeriesHighlight();
const BAR_PADDING = 0.3;
const BAR_MAX_WIDTH = 96;
const barRoot = ref<HTMLElement | null>(null);
let hovering = false;
function onHover(event: PointerEvent) {
  const rect = barRoot.value?.getBoundingClientRect();
  if (!rect || props.series.length < 2 || plot.value.width <= 0) return;
  const hx = event.clientX - rect.left;
  const hy = event.clientY - rect.top;
  const inside = hx >= plot.value.left && hx <= plot.value.left + plot.value.width && hy >= plot.value.top && hy <= plot.value.top + plot.value.height;
  if (!inside) return onLeave();
  // On a bar, not the gap beside it or the space above it: the bar fills the middle of its column (less
  // its padding, up to its widest) and rises to its stack's total.
  const column = plot.value.width / rows.value.length;
  const index = Math.min(rows.value.length - 1, Math.max(0, Math.floor((hx - plot.value.left) / column)));
  const row = rows.value[index];
  if (!row) return onLeave();
  const barWidth = Math.min(column * (1 - BAR_PADDING), BAR_MAX_WIDTH);
  const offCentre = Math.abs(hx - (plot.value.left + (index + 0.5) * column));
  const value = valueAtY(hy, plot.value, yDomain.value);
  const total = row.values.reduce((sum, part) => sum + part, 0);
  if (offCentre > barWidth / 2 || value > total || value < 0) return onLeave();
  const name = props.series[stackedSegmentIndex(row.values, value)]?.name;
  if (name === undefined) return onLeave();
  hovering = true;
  if (highlight.value !== name) highlight.value = name;
}
function onLeave() {
  if (!hovering) return;
  hovering = false;
  highlight.value = null;
}
const faded = (index: number) => highlight.value !== null && props.series[index]?.name !== highlight.value && props.series.some((s) => s.name === highlight.value);

const yAccessors = computed(() => props.series.map((_, seriesIndex) => (d: BarRow) => d.values[seriesIndex] ?? 0));
const barColor = (_: BarRow, i: number) => (faded(i) ? dimColor(seriesColor(i)) : seriesColor(i));
const legend = computed(() => props.series.map((s, index) => ({ name: s.name, color: seriesColor(index), key: s.name })));
const categoryTickFormat = (value: number) => rows.value[Math.round(value)]?.label ?? "";
const valueTickFormat = (value: number) => formatChartValue(value, props.unit);

const TICK_FONT_PX = 12;
const AXIS_GUTTER_PX = 60;
const longestLabelPx = () => Math.max(0, ...rows.value.map((row) => row.label.length)) * TICK_FONT_PX * 0.55;
const visibleTickValues = (width: number) => thinnedTickIndexes(rows.value.length, width - AXIS_GUTTER_PX, longestLabelPx());

interface StackedBarDatum {
  datum: BarRow;
}

const tooltipTriggers = {
  [StackedBar.selectors.bar]: ({ datum }: StackedBarDatum) =>
    chartTooltipHtml(datum.label, [
      ...props.series.map((s, index) => ({
        name: s.name,
        value: formatChartValue(datum.values[index], props.unit),
        color: seriesColor(index),
        dimmed: faded(index),
        highlighted: props.series.length > 1 && highlight.value === s.name,
      })),
      ...(props.series.length > 1
        ? [
            {
              name: "total",
              value: formatChartValue(
                datum.values.reduce((sum, value) => sum + value, 0),
                props.unit,
              ),
            },
          ]
        : []),
    ]),
};
</script>

<template>
  <ChartCard
    :fill="fill"
    v-model:markers-shown="markersShown"
    :title="title"
    :description="description"
    :legend="legend"
    :height="height"
    :expandable="expandable"
    :bare="bare"
    :has-markers="placed.length > 0"
    :share-query="noShare ? undefined : shareQuery"
    :share-title="noShare ? undefined : shareTitle || title"
    share-kind="bars"
    :share-data="noShare ? undefined : shareData"
  >
    <template v-if="$slots.actions" #actions>
      <slot name="actions" />
    </template>
    <template v-if="$slots.lead" #lead>
      <slot name="lead" />
    </template>
    <template #default="{ width, height: chartHeight }">
      <div ref="barRoot" @pointermove.capture="onHover" @pointerleave="onLeave">
      <ChartBrush :plot="plot" :enabled="canZoom" :pointable="hasTimes" @select="onBrush" @point="onPoint">
      <VisXYContainer :data="rows" :height="chartHeight" :padding="padding" :y-domain="yDomain" :on-render-complete="onRenderComplete" class="data-chart-vis">
        <VisTooltip :triggers="tooltipTriggers" />
        <VisStackedBar :x="x" :y="yAccessors" :color="barColor" :bar-padding="BAR_PADDING" :bar-max-width="BAR_MAX_WIDTH" :rounded-corners="2" :duration="0" />
        <VisAxis
          type="x"
          :label="xAxisLabel ?? `Time (${zoneLabel()})`"
          :tick-values="visibleTickValues(width)"
          :tick-format="categoryTickFormat"
          tick-text-fit-mode="trim"
          tick-text-trim-type="middle"
          :grid-line="false"
          :domain-line="true"
          :tick-line="true"
        />
        <VisAxis type="y" :label="yAxisLabel || title" :tick-format="valueTickFormat" :grid-line="true" :domain-line="true" :tick-line="true" />
      </VisXYContainer>
      <ChartMarkers v-if="markersShown && placed.length > 0 && plot.width > 0" :placed="placed" :top="plot.top" :height="plot.height" />
      </ChartBrush>
      </div>
      <ChartPointMenu v-model:point="point" :query="shareQuery" :domain="timeDomain" :unit="unit" />
    </template>
  </ChartCard>
</template>

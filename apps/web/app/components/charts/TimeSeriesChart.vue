<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
// The calculations of a query over time: one line per group and calculation. A simpler stand-in for
// The general line chart (card, palette, tooltip) for what the explorer draws.
import { CurveType } from "@unovis/ts";
import { VisAxis, VisCrosshair, VisLine, VisTooltip, VisXYContainer } from "@unovis/vue";
import { computed, ref } from "vue";
import ChartCard from "~/components/charts/ChartCard.vue";
import ChartBrush from "~/components/charts/ChartBrush.vue";
import ChartMarkers from "~/components/charts/ChartMarkers.vue";
import ChartPointMenu from "~/components/charts/ChartPointMenu.vue";
import ChartSelectionMenu from "~/components/charts/ChartSelectionMenu.vue";
import { type ChartPoint, lineUnderPointer, nearestTimeIndex, nearestValueIndex, valueAtY } from "~/utils/chart-point";
import { useReadOnly } from "~/composables/useReadOnly";
import { useChartZoom } from "~/composables/useChartZoom";
import { type PlotRect, plotFromRender, type Spacing, samePlot, timeRangeFromDrag } from "~/utils/chart-brush";
import { useChartPalette } from "~/composables/useChartPalette";
import { chartTooltipHtml, dimColor, formatChartValue, formatCompactValue } from "~/utils/chartPalette";
import { shareSeriesHighlight } from "~/composables/useSeriesHighlight";
import { type ChartExportData, lineExportSeries } from "~/utils/chart-share";
import { type Marker, placeMarkers } from "~/utils/markers-types";
import { type ExplorerQuery, resolveTimeframe } from "~/utils/telemetry/query";
import { axisCalculationLabel, type ChartCalculation, formatTimestamp, groupLabel, groupSignature, type TelemetryGroup, timeTickLabel, timeTicks } from "~/utils/telemetry/results";

// `markers` (deploys, incidents…) are drawn over the plot where they fall in its time span. Both axes are
// titled: `xLabel` defaults to the time axis, `yLabel` to the calculations drawn (e.g. "p95(duration)").
// `shareQuery`/`shareTitle` feed the Share menu: with a query, Copy link reopens the chart on /chart.
const props = withDefaults(
  defineProps<{
    data: ChartCalculation[];
    title?: string;
    height?: number;
    bare?: boolean;
    markers?: Marker[];
    xLabel?: string;
    yLabel?: string;
    shareQuery?: ExplorerQuery;
    shareTitle?: string;
    /** Group signatures in colour order, when several charts must colour one group alike (Explorer draws one chart per calculation). */
    groupOrder?: string[];
    /** "error" draws a lone line in red; grouped lines keep their group colours. */
    tone?: "error";
    /** A dragged span offers Find outliers, which emits `outliers` with the span. */
    outliers?: boolean;
    /** No Share menu: the chart sits in a window whose owner already shares it (a widget's Expand). */
    noShare?: boolean;
    /** Take the height the parent gives, instead of `height`. */
    fill?: boolean;
  }>(),
  {
    title: "",
    xLabel: undefined,
    yLabel: "",
    height: 220,
    bare: false,
    markers: () => [],
    shareQuery: undefined,
    shareTitle: undefined,
    groupOrder: undefined,
    tone: undefined,
    outliers: false,
    noShare: false,
    fill: false,
  },
);
const emit = defineEmits<{ outliers: [range: { from: number; to: number }] }>();

const { color, errorColor } = useChartPalette();

interface Line {
  name: string;
  calculation: number;
  signature: string;
  groups: TelemetryGroup[];
}
interface Row {
  time: number;
  values: Array<number | undefined>;
}

// Groups in the order the first calculation ranked them, so a group keeps its colour across calculations
// and matches its swatch in the table under the chart.
const groupOrder = computed(() => {
  if (props.groupOrder) return props.groupOrder;
  const order: string[] = [];
  for (const calculation of props.data)
    for (const aggregate of calculation.aggregates) {
      const signature = groupSignature(aggregate.groups);
      if (!order.includes(signature)) order.push(signature);
    }
  return order;
});

const lines = computed<Line[]>(() =>
  props.data.flatMap((calculation, index) =>
    calculation.aggregates.map((aggregate) => ({
      name: props.data.length > 1 ? `${calculation.alias} · ${groupLabel(aggregate.groups)}` : groupLabel(aggregate.groups),
      calculation: index,
      signature: groupSignature(aggregate.groups),
      groups: aggregate.groups,
    })),
  ),
);

const rows = computed<Row[]>(() => {
  const times = new Map<number, Row>();
  props.data.forEach((calculation) => {
    for (const point of calculation.series) {
      const time = new Date(point.time).getTime();
      if (!times.has(time)) times.set(time, { time, values: lines.value.map(() => undefined) });
    }
  });
  props.data.forEach((calculation, calculationIndex) => {
    for (const point of calculation.series) {
      const row = times.get(new Date(point.time).getTime());
      if (!row) continue;
      for (const aggregate of point.data) {
        const signature = groupSignature(aggregate.groups);
        const index = lines.value.findIndex((line) => line.calculation === calculationIndex && line.signature === signature);
        if (index >= 0) row.values[index] = aggregate.value;
      }
    }
  });
  // A bucket without events reads as zero, so a line drops to the axis rather than bridging the gap.
  return [...times.values()].sort((a, b) => a.time - b.time).map((row) => ({ ...row, values: row.values.map((value) => value ?? 0) }));
});

// The x axis spans the first to the last bucket; the domain is pinned to that so the markers overlay maps
// time to pixels the same way the chart does.
const domain = computed<[number, number] | undefined>(() => {
  const first = rows.value[0]?.time;
  const last = rows.value.at(-1)?.time;
  return first !== undefined && last !== undefined && last > first ? [first, last] : undefined;
});
const bucket = computed(() => {
  const last = rows.value.at(-1)?.time ?? 0;
  const before = rows.value.at(-2)?.time ?? last;
  return last - before;
});

// Where the plot sits inside the chart, as unovis reports it after each render.
const PADDING = { top: 8, right: 12 };
const plot = ref<PlotRect>({ left: 0, top: 0, width: 0, height: 0 });
function onRenderComplete(_svg: SVGSVGElement, margin: Spacing, bleed: Spacing, _cw: number, _ch: number, width: number, height: number) {
  const next = plotFromRender(margin, bleed, width, height, PADDING);
  if (!samePlot(next, plot.value)) plot.value = next;
}
const placed = computed(() => {
  if (!domain.value || props.markers.length === 0) return [];
  return placeMarkers(props.markers, domain.value[0], domain.value[1], plot.value.left, plot.value.width, bucket.value);
});
// Each chart can hide its markers, from the toggle in its header; they show by default (a shared link
// can open with them hidden).
const markersShown = defineModel<boolean>("markersShown", { default: true });

// Click and drag across the plot selects a span, which stays shaded while its menu offers what to do
// with it: find outliers (where the chart can), zoom the page's range to it, or mark it.
const zoom = useChartZoom();
const readOnly = useReadOnly();
const brushed = ref<{ from: number; to: number; x0: number; x1: number } | null>(null);
const brushMenu = ref(false);
const brushAnchor = ref({ clientX: 0, clientY: 0 });
const chartRoot = ref<HTMLElement | null>(null);
function onBrush(x0: number, x1: number) {
  // On a public page a span has nothing to offer unless the chart can explain it or the page can zoom.
  if (readOnly && !props.outliers && !zoom) return;
  const range = domain.value ? timeRangeFromDrag(x0, x1, plot.value, domain.value) : null;
  if (!range) return;
  const rect = chartRoot.value?.getBoundingClientRect();
  brushed.value = { from: range[0], to: range[1], x0: Math.min(x0, x1), x1: Math.max(x0, x1) };
  brushAnchor.value = { clientX: (rect?.left ?? 0) + Math.max(x0, x1), clientY: (rect?.top ?? 0) + plot.value.top + 24 };
  brushMenu.value = true;
}
watch(brushMenu, (open) => {
  if (!open) brushed.value = null;
});

// The value axis runs from zero (or the lowest value, when below it) to the highest, pinned so a click's
// height maps back to a value: the menu picks the line nearest it.
const yDomain = computed<[number, number]>(() => {
  let low = 0;
  let high = 0;
  for (const row of rows.value) for (const value of row.values) if (value !== undefined) [low, high] = [Math.min(low, value), Math.max(high, value)];
  return [low, high > low ? high : low + 1];
});

// A click on the plot opens the chart's menu on the bucket and the line nearest it.
const point = ref<ChartPoint | null>(null);
function onPoint(clickX: number, clickY: number, clientX: number, clientY: number) {
  if (!domain.value) return;
  const index = nearestTimeIndex(
    clickX,
    plot.value,
    domain.value,
    rows.value.map((row) => row.time),
  );
  const row = rows.value[index];
  if (!row) return;
  const lineIndex = nearestValueIndex(row.values, valueAtY(clickY, plot.value, yDomain.value));
  const line = lines.value[lineIndex];
  point.value = {
    clientX,
    clientY,
    time: row.time,
    grainMs: bucket.value || props.shareQuery?.bucketMs || 60_000,
    label: line ? line.name : null,
    color: line ? lineColor(line) : null,
    value: line ? (row.values[lineIndex] ?? null) : null,
    groups: line?.groups ?? [],
  };
}

// The line under the pointer, within a few pixels of its path: every other line fades, here and wherever the page shares the highlight (its
// table, its other charts, the legend and the tooltip).
const highlight = shareSeriesHighlight();
// The pointer was over this chart's plot: leaving it clears only what this chart set.
let hovering = false;
function onHover(event: PointerEvent) {
  const rect = chartRoot.value?.getBoundingClientRect();
  if (!rect || !domain.value || lines.value.length < 2) return;
  const hx = event.clientX - rect.left;
  const hy = event.clientY - rect.top;
  const inside = hx >= plot.value.left && hx <= plot.value.left + plot.value.width && hy >= plot.value.top && hy <= plot.value.top + plot.value.height;
  if (!inside) return onLeave();
  const index = lineUnderPointer(
    hx,
    hy,
    plot.value,
    domain.value,
    yDomain.value,
    rows.value.map((row) => row.time),
    lines.value.map((_, line) => rows.value.map((row) => row.values[line])),
  );
  const line = lines.value[index];
  // Off every line: nothing is lit.
  if (!line) return onLeave();
  hovering = true;
  if (highlight.value !== line.signature) highlight.value = line.signature;
}
function onLeave() {
  if (!hovering) return;
  hovering = false;
  highlight.value = null;
}
const faded = (line: Line) => highlight.value !== null && line.signature !== highlight.value && lines.value.some((other) => other.signature === highlight.value);

const lineColor = (line: Line) => (props.tone === "error" && lines.value.length === 1 ? errorColor.value : groupColor(line));
const groupColor = (line: Line) => color(Math.max(0, groupOrder.value.indexOf(line.signature)));
const x = (row: Row) => row.time;
const yAccessors = computed(() => lines.value.map((_, index) => (row: Row) => row.values[index]));
const colors = computed(() => lines.value.map((line) => (faded(line) ? dimColor(lineColor(line)) : lineColor(line))));
const dashes = computed(() => lines.value.map((line) => (line.calculation > 0 ? [4, 3] : undefined)));
const legend = computed(() => lines.value.map((line) => ({ name: line.name, color: lineColor(line), key: line.signature })));

// "COUNT", "p95($metadata.duration)" read as "count", "p95(duration)".
// A long title would wrap down the axis, so it is cut to what fits; the legend and tooltip carry the rest.
const axisNames = computed(() => [...new Set(props.data.map((calculation) => axisCalculationLabel(calculation.alias)))].join(", "));
const yAxisLabel = computed(() => {
  const label = props.yLabel || axisNames.value;
  return label.length > 28 ? `${label.slice(0, 27)}…` : label;
});

// The lines as drawn, for the Share menu's JSON; the window is the chart's, or the query's when empty.
const shareName = computed(() => props.shareTitle || props.title || props.yLabel || axisNames.value || "Chart");
function shareData(): ChartExportData {
  const window = domain.value
    ? { from: domain.value[0], to: domain.value[1] }
    : props.shareQuery
      ? resolveTimeframe(props.shareQuery.range, Date.now())
      : { from: Date.now(), to: Date.now() };
  return {
    kind: "timeseries",
    ...window,
    series: lineExportSeries(
      lines.value.map((line) => line.name),
      rows.value,
    ),
  };
}
defineExpose({ shareData });

// Ticks at round times, as many as fit the plot's width with room for each label.
const TICK_SPACING_PX = 84;
const ticks = computed(() => {
  const [from, to] = domain.value ?? [rows.value[0]?.time ?? 0, rows.value.at(-1)?.time ?? 0];
  const width = plot.value.width || chartRoot.value?.clientWidth || 480;
  return { ...timeTicks(from, to, Math.max(2, Math.floor(width / TICK_SPACING_PX))), spanMs: to - from };
});
const xTickFormat = (value: number) => timeTickLabel(value, ticks.value.stepMs, ticks.value.spanMs);
const yTickFormat = (value: number) => formatCompactValue(value);
const crosshairTemplate = (row: Row) =>
  chartTooltipHtml(
    `${formatTimestamp(row.time)} ${zoneLabel()}`,
    // The first dozen lines, and the hovered one wherever it falls.
    lines.value
      .map((line, index) => ({ line, index }))
      .filter(({ line, index }) => index < 12 || line.signature === highlight.value)
      .map(({ line, index }) => ({
        name: line.name,
        value: formatChartValue(row.values[index]),
        color: lineColor(line),
        dimmed: faded(line),
        highlighted: highlight.value === line.signature && lines.value.length > 1,
      })),
  );
</script>

<template>
  <ChartCard
    :fill="fill"
    v-model:markers-shown="markersShown"
    :title="title"
    :legend="legend"
    :height="height"
    :bare="bare"
    :has-markers="placed.length > 0"
    :share-query="noShare ? undefined : shareQuery"
    :share-title="noShare ? undefined : shareName"
    share-kind="timeseries"
    :share-data="noShare ? undefined : shareData"
  >
    <template v-if="$slots.lead" #lead>
      <slot name="lead" />
    </template>
    <template #default="{ height: chartHeight }">
      <div ref="chartRoot" @pointermove.capture="onHover" @pointerleave="onLeave">
      <ChartBrush :plot="plot" :enabled="!!domain" :pointable="!!domain" @select="onBrush" @point="onPoint">
      <VisXYContainer :data="rows" :height="chartHeight" :padding="PADDING" :x-domain="domain" :y-domain="yDomain" :on-render-complete="onRenderComplete" class="data-chart-vis">
        <VisLine :x="x" :y="yAccessors" :color="colors" :line-dash-array="dashes" :line-width="1.5" :curve-type="CurveType.Linear" :duration="0" />
        <VisCrosshair :template="crosshairTemplate" :color="colors" />
        <VisTooltip />
        <VisAxis type="x" :label="xLabel ?? `Time (${zoneLabel()})`" :grid-line="false" :domain-line="true" :tick-line="true" :tick-values="ticks.values" :tick-format="xTickFormat" />
        <VisAxis type="y" :label="yAxisLabel" :grid-line="true" :domain-line="true" :tick-line="true" :tick-format="yTickFormat" />
      </VisXYContainer>
      <ChartMarkers v-if="markersShown && placed.length > 0 && plot.width > 0" :placed="placed" :top="plot.top" :height="plot.height" />
      <div
        v-if="brushed"
        class="pointer-events-none absolute border-x"
        :style="{ left: `${brushed.x0}px`, width: `${brushed.x1 - brushed.x0}px`, top: `${plot.top}px`, height: `${plot.height}px`, backgroundColor: `color-mix(in oklab, ${color(1)} 14%, transparent)`, borderColor: color(1) }"
      />
      </ChartBrush>
      </div>
      <ChartPointMenu v-model:point="point" :query="shareQuery" :domain="domain" />
      <ChartSelectionMenu
        v-if="brushed"
        v-model:open="brushMenu"
        :anchor="brushAnchor"
        :range="{ from: brushed.from, to: brushed.to }"
        :outliers="outliers"
        @outliers="emit('outliers', { from: brushed.from, to: brushed.to })"
      />
    </template>
  </ChartCard>
</template>

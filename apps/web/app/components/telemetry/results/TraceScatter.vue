<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import { VisAxis, VisScatter, VisXYContainer } from "@unovis/vue";
import ChartBrush from "~/components/charts/ChartBrush.vue";
import ChartCard from "~/components/charts/ChartCard.vue";
import ChartMarkers from "~/components/charts/ChartMarkers.vue";
import { useChartZoom } from "~/composables/useChartZoom";
import { useReadOnly } from "~/composables/useReadOnly";
import { nearestPoint, type PlotRect, plotFromRender, type Spacing, samePlot, timeRangeFromDrag } from "~/utils/chart-brush";
import { useChartPalette } from "~/composables/useChartPalette";
import { formatCompactValue, traceTooltipHtml } from "~/utils/chartPalette";
import { type ChartExportData, scatterExportSeries } from "~/utils/chart-share";
import { type Marker, placeMarkers } from "~/utils/markers-types";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import { formatDuration, formatTimestamp, timeTickLabel, timeTicks, type TracePoint } from "~/utils/telemetry/results";

// `shareQuery`/`shareTitle` feed the Share menu: with a query, Copy link reopens the scatter on /chart.
const props = withDefaults(
  defineProps<{
    points: TracePoint[];
    from: number;
    to: number;
    markers?: Marker[];
    shareQuery?: ExplorerQuery;
    shareTitle?: string;
    bare?: boolean;
    openable?: (traceId: string) => boolean;
  }>(),
  {
    markers: () => [],
    bare: false,
    shareQuery: undefined,
    shareTitle: undefined,
  },
);
const emit = defineEmits<{ select: [traceId: string] }>();

const { color } = useChartPalette();
const SUCCESS = 0;
const FAILURE = 7;

const legend = computed(() => [
  { name: "Success", color: color(SUCCESS) },
  { name: "Failure", color: color(FAILURE) },
]);
const yDomain = computed<[number, number]>(() => [0, Math.max(1, ...props.points.map((point) => point.y)) * 1.1]);
const xDomain = computed<[number, number]>(() => [props.from, props.to]);

const pointColor = (point: TracePoint) => color(point.failed ? FAILURE : SUCCESS);
const yTickFormat = (value: number) => formatCompactValue(value);

// Click and drag across the plot zooms the explorer's range to that span.
const zoom = useChartZoom();
const PADDING = { top: 8, right: 12 };
const plot = ref<PlotRect>({ left: 0, top: 0, width: 0, height: 0 });
function onRenderComplete(_svg: SVGSVGElement, margin: Spacing, bleed: Spacing, _cw: number, _ch: number, width: number, height: number) {
  const next = plotFromRender(margin, bleed, width, height, PADDING);
  if (!samePlot(next, plot.value)) plot.value = next;
}
function onBrush(x0: number, x1: number) {
  const range = timeRangeFromDrag(x0, x1, plot.value, xDomain.value);
  if (range && zoom) zoom(range[0], range[1]);
}

// Markers over the continuous time axis, hidden from the header toggle.
const placed = computed(() => (props.markers.length > 0 ? placeMarkers(props.markers, props.from, props.to, plot.value.left, plot.value.width) : []));
const markersShown = defineModel<boolean>("markersShown", { default: true });
const shareData = (): ChartExportData => ({ kind: "scatter", from: props.from, to: props.to, series: scatterExportSeries(props.points) });
defineExpose({ shareData });

// Hover and click pick the point nearest the pointer, within HIT_RADIUS pixels, rather than needing the
// pointer on a 7px dot: the hovered point gets a ring and its tooltip, and a click opens its trace.
const HIT_RADIUS = 16;
const readOnly = useReadOnly();
// A snapshot page opens only the traces it froze whole (`openable`); hovering any other shows its point only.
const canOpen = (traceId: string) => !readOnly || (props.openable?.(traceId) ?? false);
const root = ref<HTMLElement | null>(null);
// Ticks at round times, as many as fit the plot's width with room for each label.
const ticks = computed(() => timeTicks(props.from, props.to, Math.max(2, Math.floor((plot.value.width || root.value?.clientWidth || 480) / 84))));
const xTickFormat = (value: number) => timeTickLabel(value, ticks.value.stepMs, props.to - props.from);
const hovered = shallowRef<{ point: TracePoint; px: number; py: number } | null>(null);
function onMove(event: MouseEvent) {
  const rect = root.value?.getBoundingClientRect();
  if (!rect) return;
  hovered.value = nearestPoint(props.points, event.clientX - rect.left, event.clientY - rect.top, plot.value, xDomain.value, yDomain.value, HIT_RADIUS);
}
function onClick() {
  if (hovered.value && canOpen(hovered.value.point.traceId)) emit("select", hovered.value.point.traceId);
}
const tooltip = computed(() => {
  const current = hovered.value;
  if (!current) return null;
  const point = current.point;
  const rows = [
    { name: "Duration", value: formatDuration(point.y), mono: true },
    ...(point.services?.length ? [{ name: point.services.length === 1 ? "Service" : "Services", value: point.services.join(", ") }] : []),
    ...(point.spans !== undefined ? [{ name: "Spans", value: String(point.spans), mono: true }] : []),
    point.failed ? { name: "Error", value: point.error || "Failed", tone: "var(--ui-error)" } : { name: "Status", value: "No errors" },
    { name: "Trace ID", value: point.traceId, mono: true },
  ];
  const html = traceTooltipHtml(formatTimestamp(point.x), {
    name: point.entry || point.traceId,
    color: pointColor(point),
    rows,
    hint: canOpen(point.traceId) ? "Click to open the trace" : undefined,
  });
  // Drawn over the page, so the card never clips it: right of the point, flipped left past the middle of the
  // plot, and above the point when it would run past the bottom of the window.
  const rect = root.value?.getBoundingClientRect();
  const x = (rect?.left ?? 0) + current.px;
  const y = (rect?.top ?? 0) + current.py;
  const flip = current.px > plot.value.left + plot.value.width / 2;
  const up = import.meta.client && y > window.innerHeight - 280;
  const tx = flip ? "calc(-100% - 12px)" : "12px";
  const ty = up ? "calc(-100% + 12px)" : "-12px";
  return { html, style: { top: `${y}px`, left: `${x}px`, transform: `translate(${tx}, ${ty})` } };
});
</script>

<template>
  <ChartCard v-model:markers-shown="markersShown" title="Duration (ms)" :legend="legend" show-legend :height="220" :expandable="false" :bare="bare" :has-markers="placed.length > 0"
    :share-query="shareQuery"
    :share-title="shareTitle || 'Trace durations'"
    share-kind="scatter"
    :share-data="shareData"
  >
    <template #default="{ height }">
      <div ref="root" class="relative" :class="hovered && canOpen(hovered.point.traceId) && 'cursor-pointer'" @mousemove="onMove" @mouseleave="hovered = null" @click="onClick">
      <ChartBrush :plot="plot" :enabled="!!zoom" @select="onBrush">
      <VisXYContainer :height="height" :x-domain="xDomain" :y-domain="yDomain" :padding="PADDING" :on-render-complete="onRenderComplete" class="data-chart-vis">
        <VisScatter :data="points" :x="(point: TracePoint) => point.x" :y="(point: TracePoint) => point.y" :color="pointColor" :size="7" :duration="0" />
        <VisAxis type="x" :label="`Time (${zoneLabel()})`" :grid-line="false" :domain-line="true" :tick-line="true" :tick-values="ticks.values" :tick-format="xTickFormat" />
        <VisAxis type="y" label="Duration (ms)" :grid-line="true" :domain-line="true" :tick-line="true" :tick-format="yTickFormat" />
      </VisXYContainer>
      <ChartMarkers v-if="markersShown && placed.length > 0 && plot.width > 0" :placed="placed" :top="plot.top" :height="plot.height" />
      </ChartBrush>
      <template v-if="hovered && tooltip">
        <div
          class="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
          :style="{ left: `${hovered.px}px`, top: `${hovered.py}px`, borderColor: pointColor(hovered.point) }"
        />
        <!-- eslint-disable-next-line vue/no-v-html -- chartTooltipHtml escapes every value. -->
        <Teleport to="body"><div class="pointer-events-none fixed z-50 w-max" :style="tooltip.style" v-html="tooltip.html" /></Teleport>
      </template>
      </div>
    </template>
  </ChartCard>
</template>

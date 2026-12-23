<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import type { HeatmapResult } from "@loglane/telemetry/query";
import ChartPointMenu from "~/components/charts/ChartPointMenu.vue";
import ChartSelectionMenu from "~/components/charts/ChartSelectionMenu.vue";
import Quantity from "~/components/Quantity.vue";
import { useChartPalette } from "~/composables/useChartPalette";
import type { ChartPoint } from "~/utils/chart-point";
import { grainLabel } from "~/utils/chart-point";
import { formatCompactValue } from "~/utils/chartPalette";
import {
  binRange,
  boxBetween,
  boxCount,
  bucketIndex,
  cellAt,
  cellIntensity,
  type HeatmapBox,
  maxCellCount,
  nearbyBins,
  oppositeCorner,
  timeBand,
  valueTicks,
} from "~/utils/heatmap";
import { withFilter } from "~/utils/telemetry/field-actions";
import type { ExplorerQuery, Filter } from "~/utils/telemetry/query";
import { bucketLabel, formatTimestamp } from "~/utils/telemetry/results";

// HEATMAP(key): time across, the key's value up, each cell shaded from light blue (few events) to deep
// indigo (many), on a log scale so rare slow events still show. With `selectable`:
// - hovering lists the hovered bin and its neighbours with their counts;
// - a click on a cell opens the chart menu for that cell (its trace, its events, zoom, a marker);
// - a drag draws a box over whole cells, or a time-only band when dragged along the time axis; the box
//   keeps corner handles to resize it, and opens a menu: Find outliers (with `outliers`), zoom, a marker.
const props = withDefaults(
  defineProps<{
    heatmap: HeatmapResult;
    height?: number;
    fill?: boolean;
    yLabel?: string;
    unit?: string;
    selectable?: boolean;
    outliers?: boolean;
    query?: ExplorerQuery;
    valueKey?: string;
  }>(),
  { height: 220, fill: false, yLabel: "", unit: undefined, selectable: false, outliers: false, query: undefined, valueKey: undefined },
);
const box = defineModel<HeatmapBox | null>("box", { default: null });
const emit = defineEmits<{ outliers: [] }>();

const { color } = useChartPalette();
// The selection is orange throughout: the box, and its bars in Outliers.
const SELECTION = computed(() => color(1));
// Room for the axes as the line charts draw them (unovis: 12px ticks, 14px titles).
const MARGIN = { top: 8, right: 12, bottom: 44, left: 64 };
const AXIS_STRIP = 20;

const container = ref<HTMLElement | null>(null);
const surface = ref<SVGRectElement | null>(null);
const { width, height: measured } = useElementSize(container);
// With `fill`, the heatmap takes the height its parent gives it.
const drawnHeight = computed(() => (props.fill && measured.value > 0 ? Math.floor(measured.value) : props.height));
const plotWidth = computed(() => Math.max(0, width.value - MARGIN.left - MARGIN.right));
const plotHeight = computed(() => Math.max(0, drawnHeight.value - MARGIN.top - MARGIN.bottom));
const cellWidth = computed(() => plotWidth.value / Math.max(1, props.heatmap.buckets));
const cellHeight = computed(() => plotHeight.value / Math.max(1, props.heatmap.bins));

const max = computed(() => maxCellCount(props.heatmap));
const counts = computed(() => new Map(props.heatmap.cells.map((cell) => [`${bucketIndex(props.heatmap, cell.bucketMs)}:${cell.bin}`, cell.count])));
const countAt = (bucket: number, bin: number) => counts.value.get(`${bucket}:${bin}`) ?? 0;
// Light blue for a few events, deep indigo for the most.
function shade(count: number) {
  const intensity = cellIntensity(count, max.value);
  return { fill: `color-mix(in oklab, ${color(6)} ${Math.round(intensity * 100)}%, ${color(0)})`, opacity: 0.25 + 0.75 * intensity };
}
const cells = computed(() =>
  props.heatmap.cells.map((cell) => {
    const bucket = bucketIndex(props.heatmap, cell.bucketMs);
    return { key: `${bucket}:${cell.bin}`, x: bucket * cellWidth.value, y: plotHeight.value - (cell.bin + 1) * cellHeight.value, ...shade(cell.count) };
  }),
);

const span = computed(() => props.heatmap.buckets * props.heatmap.grainMs);
const domain = computed<[number, number]>(() => [props.heatmap.startMs, props.heatmap.startMs + span.value]);
const yTicks = computed(() =>
  valueTicks(props.heatmap.min, props.heatmap.max).map((value) => ({
    value,
    y: plotHeight.value - ((value - props.heatmap.min) / (props.heatmap.max - props.heatmap.min || 1)) * plotHeight.value,
  })),
);
// About one time label per 90 pixels, on bucket boundaries.
const xTicks = computed(() => {
  const count = Math.max(2, Math.floor(plotWidth.value / 90));
  const step = Math.max(1, Math.ceil(props.heatmap.buckets / count));
  const ticks: Array<{ x: number; label: string }> = [];
  for (let bucket = 0; bucket < props.heatmap.buckets; bucket += step) {
    const ms = props.heatmap.startMs + bucket * props.heatmap.grainMs;
    ticks.push({ x: bucket * cellWidth.value, label: bucketLabel(new Date(ms).toISOString(), span.value, props.heatmap.grainMs) });
  }
  return ticks;
});
const value = (n: number) => formatCompactValue(n, props.unit);
const range = (bin: number) => {
  const [lo, hi] = binRange(props.heatmap, bin);
  return `${value(lo)} – ${value(hi)}`;
};

// ---------- pointer: hover, click, drag, resize ----------

type Mode = "box" | "time";
const hover = ref<{ bucket: number; bin: number; left: number; top: number } | null>(null);
const drag = ref<{ mode: Mode; anchor: { bucket: number; bin: number }; moved: boolean } | null>(null);

// Where a pointer is on the grid, wherever it was captured.
function cellOf(event: PointerEvent) {
  const rect = surface.value?.getBoundingClientRect();
  if (!rect) return { bucket: 0, bin: 0 };
  return cellAt(props.heatmap, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
}

function begin(event: PointerEvent, mode: Mode, anchor: { bucket: number; bin: number }, moved = false) {
  if (!props.selectable || event.button !== 0) return;
  event.stopPropagation();
  (event.currentTarget as Element).setPointerCapture(event.pointerId);
  drag.value = { mode, anchor, moved };
  selectionMenu.value = false;
}
const onPlotDown = (event: PointerEvent) => begin(event, "box", cellOf(event));
const onAxisDown = (event: PointerEvent) => begin(event, "time", cellOf(event));
function onHandleDown(event: PointerEvent, corner: "tl" | "tr" | "bl" | "br") {
  if (!box.value) return;
  begin(event, box.value.time ? "time" : "box", oppositeCorner(box.value, corner), true);
}

function onMove(event: PointerEvent) {
  const cell = cellOf(event);
  const bounds = container.value?.getBoundingClientRect();
  hover.value = bounds && !drag.value ? { ...cell, left: event.clientX - bounds.left, top: event.clientY - bounds.top } : null;
  const current = drag.value;
  if (!current) return;
  if (cell.bucket !== current.anchor.bucket || cell.bin !== current.anchor.bin) current.moved = true;
  if (current.moved) box.value = current.mode === "time" ? timeBand(props.heatmap, current.anchor.bucket, cell.bucket) : boxBetween(current.anchor, cell);
}

function onUp(event: PointerEvent) {
  const current = drag.value;
  if (!current) return;
  drag.value = null;
  if (current.moved) {
    anchor.value = { clientX: event.clientX, clientY: event.clientY };
    selectionMenu.value = true;
    return;
  }
  // A click: the box goes, and a cell opens its menu.
  box.value = null;
  if (current.mode === "box") openCell(cellOf(event), event);
}

// ---------- the menus ----------

const anchor = ref({ clientX: 0, clientY: 0 });
const selectionMenu = ref(false);
const selectedRange = computed(() =>
  box.value
    ? { from: props.heatmap.startMs + box.value.bucket0 * props.heatmap.grainMs, to: props.heatmap.startMs + (box.value.bucket1 + 1) * props.heatmap.grainMs }
    : { from: 0, to: 0 },
);
const selectedDetail = computed(() => {
  const current = box.value;
  if (!current) return "";
  const events = `${boxCount(props.heatmap, current).toLocaleString("en-US")} events`;
  if (current.time) return events;
  const [lo] = binRange(props.heatmap, current.bin0);
  const [, hi] = binRange(props.heatmap, current.bin1);
  const name = props.valueKey ? `${props.valueKey.replace(/^\$(metadata|span)\./, "")} ` : "";
  return `${name}${value(lo)} – ${value(hi)} · ${events}`;
});

// A cell's menu works on the events of its time bucket and value bin.
const point = ref<ChartPoint | null>(null);
const cellQuery = ref<ExplorerQuery | undefined>(undefined);
function openCell(cell: { bucket: number; bin: number }, event: PointerEvent) {
  const count = countAt(cell.bucket, cell.bin);
  if (!count) return;
  const [lo, hi] = binRange(props.heatmap, cell.bin);
  // Its value range narrows the query, unless the query's filters are alternatives (OR), which it cannot join.
  cellQuery.value = props.query;
  if (props.query && props.valueKey && (props.query.filterCombination === "and" || props.query.filters.length <= 1)) {
    const filters: Filter[] = [
      { key: props.valueKey, type: "number", operation: "gte", value: String(lo) },
      { key: props.valueKey, type: "number", operation: cell.bin === props.heatmap.bins - 1 ? "lte" : "lt", value: String(hi) },
    ];
    cellQuery.value = filters.reduce<ExplorerQuery>((query, filter) => withFilter(query, filter), { ...props.query, filterCombination: "and" });
  }
  point.value = {
    clientX: event.clientX,
    clientY: event.clientY,
    time: props.heatmap.startMs + cell.bucket * props.heatmap.grainMs,
    grainMs: props.heatmap.grainMs,
    label: range(cell.bin),
    color: shade(count).fill,
    value: count,
    groups: [],
  };
}

const boxRect = computed(() => {
  const current = box.value;
  if (!current) return null;
  return {
    x: current.bucket0 * cellWidth.value,
    y: plotHeight.value - (current.bin1 + 1) * cellHeight.value,
    width: (current.bucket1 - current.bucket0 + 1) * cellWidth.value,
    height: (current.bin1 - current.bin0 + 1) * cellHeight.value,
  };
});
const handles = computed(() => {
  const rect = boxRect.value;
  if (!rect || !props.selectable) return [];
  return (
    [
      ["tl", rect.x, rect.y],
      ["tr", rect.x + rect.width, rect.y],
      ["bl", rect.x, rect.y + rect.height],
      ["br", rect.x + rect.width, rect.y + rect.height],
    ] as const
  ).map(([corner, x, y]) => ({ corner, x, y }));
});

// The hover card: the hovered bin and its neighbours in that bucket, highest first.
const card = computed(() => {
  const current = hover.value;
  // A menu, once open, has the stage.
  if (!current || point.value || selectionMenu.value) return null;
  const rows = nearbyBins(props.heatmap, current.bin).map((bin) => {
    const count = countAt(current.bucket, bin);
    return { bin, range: range(bin), count, swatch: count ? shade(count) : null, hovered: bin === current.bin };
  });
  return {
    time: `${formatTimestamp(props.heatmap.startMs + current.bucket * props.heatmap.grainMs)} ${zoneLabel()} (${grainLabel(props.heatmap.grainMs)})`,
    rows,
    left: current.left + 16 + 240 > width.value ? current.left - 16 - 240 : current.left + 16,
    top: Math.max(0, Math.min(current.top - 40, drawnHeight.value - 170)),
  };
});
</script>

<template>
  <div ref="container" class="relative w-full select-none" :class="fill && 'min-h-0 flex-1'" :style="fill ? undefined : { height: `${height}px` }">
    <svg v-if="width" :width="width" :height="drawnHeight" class="heatmap-axes block overflow-visible">
      <g :transform="`translate(${MARGIN.left},${MARGIN.top})`">
        <!-- Value axis: gridlines and round labels. -->
        <g v-for="tick in yTicks" :key="`y${tick.value}`">
          <line :x1="0" :x2="plotWidth" :y1="tick.y" :y2="tick.y" class="grid" />
          <line :x1="-5" :x2="0" :y1="tick.y" :y2="tick.y" class="tick" />
          <text :x="-9" :y="tick.y" text-anchor="end" dominant-baseline="middle" class="tick-label">{{ value(tick.value) }}</text>
        </g>
        <g v-for="tick in xTicks" :key="`x${tick.x}`">
          <line :x1="tick.x" :x2="tick.x" :y1="plotHeight" :y2="plotHeight + 5" class="tick" />
          <text :x="tick.x" :y="plotHeight + 19" text-anchor="middle" class="tick-label">{{ tick.label }}</text>
        </g>
        <line :x1="0" :x2="0" :y1="0" :y2="plotHeight" class="domain" />
        <line :x1="0" :x2="plotWidth" :y1="plotHeight" :y2="plotHeight" class="domain" />
        <text :x="plotWidth / 2" :y="plotHeight + 40" text-anchor="middle" class="axis-label">Time ({{ zoneLabel() }})</text>
        <text v-if="yLabel" :transform="`translate(${-MARGIN.left + 12},${plotHeight / 2}) rotate(-90)`" text-anchor="middle" class="axis-label">{{ yLabel }}</text>

        <rect
          v-for="cell in cells"
          :key="cell.key"
          :x="cell.x"
          :y="cell.y"
          :width="Math.max(1, cellWidth - 0.5)"
          :height="Math.max(1, cellHeight - 0.5)"
          :style="{ fill: cell.fill }"
          :fill-opacity="cell.opacity"
        />
        <rect
          v-if="hover && !drag"
          :x="hover.bucket * cellWidth"
          :y="plotHeight - (hover.bin + 1) * cellHeight"
          :width="cellWidth"
          :height="cellHeight"
          fill="none"
          stroke="var(--ui-text-highlighted)"
          stroke-width="1.5"
        />
        <line v-if="hover && !drag" :x1="(hover.bucket + 0.5) * cellWidth" :x2="(hover.bucket + 0.5) * cellWidth" :y1="0" :y2="plotHeight" stroke="var(--ui-text-dimmed)" stroke-dasharray="2 3" />

        <!-- The pointer surfaces: the plot draws boxes, the strip under it draws time bands. -->
        <rect
          ref="surface"
          :width="plotWidth"
          :height="plotHeight"
          fill="transparent"
          :class="selectable ? 'cursor-crosshair' : ''"
          @pointermove="onMove"
          @pointerdown="onPlotDown"
          @pointerup="onUp"
          @pointerleave="hover = null"
        />
        <rect
          v-if="selectable"
          :y="plotHeight"
          :width="plotWidth"
          :height="AXIS_STRIP"
          fill="transparent"
          class="cursor-ew-resize"
          @pointermove="onMove"
          @pointerdown="onAxisDown"
          @pointerup="onUp"
          @pointerleave="hover = null"
        />

        <g v-if="boxRect" class="pointer-events-none">
          <rect :x="boxRect.x" :y="boxRect.y" :width="boxRect.width" :height="boxRect.height" :fill="SELECTION" fill-opacity="0.16" :stroke="SELECTION" stroke-width="1.5" />
        </g>
        <rect
          v-for="handle in handles"
          :key="handle.corner"
          :x="handle.x - 4"
          :y="handle.y - 4"
          width="8"
          height="8"
          rx="1.5"
          fill="var(--ui-bg)"
          :stroke="SELECTION"
          stroke-width="1.5"
          :class="handle.corner === 'tl' || handle.corner === 'br' ? 'cursor-nwse-resize' : 'cursor-nesw-resize'"
          @pointerdown="(event) => onHandleDown(event, handle.corner)"
          @pointermove="onMove"
          @pointerup="onUp"
        />
      </g>
    </svg>

    <div
      v-if="card"
      class="pointer-events-none absolute z-10 w-60 overflow-hidden rounded-lg border border-(--ui-border) bg-(--ui-bg) text-xs shadow-lg"
      :style="{ left: `${card.left}px`, top: `${card.top}px` }"
    >
      <p v-if="selectable" class="border-b border-(--ui-border) bg-(--ui-bg-elevated)/60 px-3 py-1.5 font-medium text-(--ui-text-highlighted)">Click or drag for actions</p>
      <div class="px-3 py-2">
        <p class="text-(--ui-text-muted)">{{ card.time }}</p>
        <div class="mt-2 grid grid-cols-[0.75rem_1fr_auto] items-center gap-x-2 border-b border-(--ui-border) pb-1 text-[11px] text-(--ui-text-dimmed)">
          <span />
          <span>Bucket</span>
          <span class="text-right">Events</span>
        </div>
        <div
          v-for="row in card.rows"
          :key="row.bin"
          class="-mx-1 grid grid-cols-[0.75rem_1fr_auto] items-center gap-x-2 rounded px-1 py-0.5"
          :class="row.hovered ? 'bg-(--ui-bg-elevated) text-(--ui-text-highlighted)' : 'text-(--ui-text-muted)'"
        >
          <span class="h-3.5 w-3 rounded-[2px]" :class="!row.swatch && 'border border-(--ui-border)'" :style="row.swatch ? { backgroundColor: row.swatch.fill, opacity: row.swatch.opacity } : {}" />
          <Quantity class="font-mono" :text="row.range" />
          <span class="text-right font-mono tabular-nums" :class="row.hovered && 'font-medium'">{{ row.count.toLocaleString("en-US") }}</span>
        </div>
      </div>
    </div>

    <ChartSelectionMenu
      v-if="box"
      v-model:open="selectionMenu"
      :anchor="anchor"
      :range="selectedRange"
      :detail="selectedDetail"
      :outliers="outliers"
      adjustable
      @outliers="emit('outliers')"
    />
    <ChartPointMenu v-model:point="point" :query="cellQuery" :domain="domain" />
  </div>
</template>

<style scoped>
/* The axes read the same unovis variables as the line charts, so both kinds of chart match in either theme. */
.heatmap-axes {
  font-family: var(--vis-font-family, Inter, Arial, "Helvetica Neue", Helvetica, sans-serif);
}
.heatmap-axes .tick-label {
  font-size: var(--vis-axis-tick-label-font-size, 12px);
  font-weight: 500;
  fill: var(--vis-axis-tick-label-color);
}
.heatmap-axes .axis-label {
  font-size: var(--vis-axis-label-font-size, 14px);
  font-weight: 500;
  fill: var(--vis-axis-label-color);
}
.heatmap-axes .grid {
  stroke: var(--vis-axis-grid-color);
}
.heatmap-axes .tick,
.heatmap-axes .domain {
  stroke: var(--vis-axis-domain-color, var(--vis-axis-tick-color, rgba(0, 0, 0, 0.3)));
}
</style>

<script setup lang="ts">
import { useChartPalette } from "~/composables/useChartPalette";
import type { Widget } from "~/utils/api-types";

// A dashboard's layout in miniature: each widget at its width, drawn as its kind of chart. Shared by the
// dashboard tiles and the template cards; `seed` (the dashboard's or the template's id) picks the colour and
// the shapes, so a sketch looks the same on every visit.
const props = defineProps<{ seed: string; widgets: Array<Pick<Widget, "id" | "title" | "type" | "width">> }>();

// The first widgets fit the sketch; the rest fade out under its bottom edge.
const SKETCHED = 9;
const SPAN: Record<number, string> = { 4: "col-span-4", 6: "col-span-6", 12: "col-span-12" };
const span = (widget: Pick<Widget, "width">) => SPAN[widget.width] ?? "col-span-6";

// Each widget is drawn from its id, so a tile looks the same on every visit but no two widgets alike: how
// many series a chart has, their shapes and the bars' heights. One colour per tile, picked by the dashboard's
// id from the chart palette, marks each widget's main series; the rest is grey, so a wall of tiles stays calm.
const { palette } = useChartPalette();
function random(seed: string) {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    state ^= state >>> 16;
    return (state >>> 0) / 4294967296;
  };
}
function walk(next: () => number, points: number, low: number, high: number): number[] {
  let value = low + next() * (high - low);
  const trend = (next() - 0.5) * 0.12;
  return Array.from({ length: points }, () => {
    value = Math.min(high, Math.max(low, value + (next() - 0.5) * 0.35 * (high - low) + trend * (high - low)));
    return value;
  });
}
const path = (values: number[]) =>
  values.map((value, index) => `${index === 0 ? "M" : "L"}${((index / (values.length - 1)) * 100).toFixed(1)} ${(30 - value * 30).toFixed(1)}`).join(" ");

type Sketch =
  | { kind: "timeseries"; lines: Array<{ d: string; color: string }>; area: string | null; areaColor: string }
  | { kind: "bar"; bars: Array<{ parts: Array<{ height: number; color: string }> }> }
  | { kind: "statistic"; color: string; width: number; spark: string }
  | { kind: "heatmap"; color: string; cells: Array<{ x: number; y: number; strength: number }> }
  | { kind: "table"; rows: Array<{ label: number; value: number; color: string }> }
  | { kind: "list"; rows: Array<{ text: number; color: string }> };

function sketch(widget: Pick<Widget, "id" | "title" | "type" | "width">): Sketch {
  const next = random(`${props.seed}:${widget.id}`);
  const accent = accentColour.value;
  let used = 0;
  // The first series a widget draws takes the tile's colour, the others grey.
  const pick = () => (used++ === 0 ? accent : MUTED);
  if (widget.type === "timeseries") {
    const count = 1 + Math.floor(next() * 3);
    const lines = Array.from({ length: count }, (_, index) => ({ d: path(walk(next, 14, 0.1 + index * 0.05, 0.95 - index * 0.15)), color: pick() }));
    const first = lines[0];
    const area = count === 1 && first && next() > 0.4 ? `${first.d} L100 30 L0 30 Z` : null;
    return { kind: "timeseries", lines: lines.reverse(), area, areaColor: first?.color ?? accent };
  }
  // A heatmap: dense and low, a few cells higher up, in the tile's colour.
  if (widget.type === "heatmap") {
    const cells = Array.from({ length: 16 }, (_, column) =>
      Array.from({ length: 5 }, (_, row) => ({ x: column, y: row, strength: Math.max(0, 1 - row / 2.2) * (0.3 + next() * 0.7) + (row >= 3 && next() > 0.85 ? 0.5 : 0) })),
    )
      .flat()
      .filter((cell) => cell.strength > 0.08);
    return { kind: "heatmap", color: accent, cells };
  }
  // Bars over time and bars by group draw alike at this size.
  if (widget.type === "bar" || widget.type === "stacked") {
    const stacked = next() > 0.5;
    const colourA = pick();
    const colourB = pick();
    const heights = walk(next, 6 + Math.floor(next() * 6), 0.2, 1);
    return {
      kind: "bar",
      bars: heights.map((height) => ({
        parts: stacked
          ? [
              { height: height * (0.4 + next() * 0.3), color: colourA },
              { height: height * (0.2 + next() * 0.2), color: colourB },
            ]
          : [{ height, color: colourA }],
      })),
    };
  }
  // A list: rows of text, the first one's marker in the tile's colour.
  if (widget.type === "list") return { kind: "list", rows: Array.from({ length: 4 }, () => ({ text: 40 + next() * 50, color: pick() })) };
  if (widget.type === "statistic") return { kind: "statistic", color: accent, width: 30 + next() * 30, spark: path(walk(next, 10, 0.2, 0.9)) };
  const colour = accent;
  return { kind: "table", rows: Array.from({ length: 3 }, () => ({ label: 35 + next() * 45, value: 20 + next() * 80, color: colour })) };
}
const MUTED = "color-mix(in oklab, var(--ui-text-dimmed) 55%, transparent)";
const accentColour = computed(() => {
  const colours = palette.value;
  return (colours[Math.floor(random(props.seed)() * colours.length)] as string | undefined) ?? "var(--ui-data)";
});
const sketched = computed(() => props.widgets.slice(0, SKETCHED).map((widget) => ({ widget, sketch: sketch(widget), title: 30 + random(widget.id)() * 40 })));
</script>

<template>
  <div v-if="sketched.length" class="grid grid-cols-12 gap-1.5">
    <div
      v-for="{ widget, sketch: drawn, title } in sketched"
      :key="widget.id"
      :class="[span(widget), widget.type === 'statistic' ? 'h-10' : 'h-14']"
      class="flex flex-col gap-1 overflow-hidden rounded-[3px] border border-(--ui-border) bg-(--ui-bg) p-1.5"
      :title="widget.title"
    >
      <span class="h-[3px] shrink-0 rounded-full bg-(--ui-text-dimmed)/30" :style="{ width: `${title}%` }" aria-hidden="true" />
      <svg v-if="drawn.kind === 'timeseries'" viewBox="0 0 100 30" preserveAspectRatio="none" class="min-h-0 w-full flex-1" aria-hidden="true">
        <path v-if="drawn.area" :d="drawn.area" :fill="drawn.areaColor" fill-opacity="0.15" />
        <path v-for="(line, index) in drawn.lines" :key="index" :d="line.d" fill="none" :stroke="line.color" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
      </svg>
      <div v-else-if="drawn.kind === 'bar'" class="flex min-h-0 w-full flex-1 items-end gap-[2px]" aria-hidden="true">
        <span v-for="(bar, index) in drawn.bars" :key="index" class="flex h-full flex-1 flex-col-reverse">
          <span v-for="(part, partIndex) in bar.parts" :key="partIndex" class="w-full first:rounded-b-[1px] last:rounded-t-[1px]" :style="{ height: `${part.height * 100}%`, background: part.color }" />
        </span>
      </div>
      <svg v-else-if="drawn.kind === 'heatmap'" viewBox="0 0 16 5" preserveAspectRatio="none" class="min-h-0 w-full flex-1" aria-hidden="true">
        <rect v-for="cell in drawn.cells" :key="`${cell.x}:${cell.y}`" :x="cell.x + 0.1" :y="4 - cell.y + 0.1" width="0.8" height="0.8" :fill="drawn.color" :fill-opacity="0.15 + Math.min(1, cell.strength) * 0.85" />
      </svg>
      <div v-else-if="drawn.kind === 'statistic'" class="flex min-h-0 flex-1 items-end justify-between gap-2" aria-hidden="true">
        <span class="h-3 rounded-[2px] bg-(--ui-text-dimmed)/40" :style="{ width: `${drawn.width}%` }" />
        <svg viewBox="0 0 100 30" preserveAspectRatio="none" class="h-3 w-1/3" aria-hidden="true">
          <path :d="drawn.spark" fill="none" :stroke="drawn.color" stroke-width="1.25" vector-effect="non-scaling-stroke" />
        </svg>
      </div>
      <div v-else-if="drawn.kind === 'list'" class="flex min-h-0 w-full flex-1 flex-col justify-end gap-[3px]" aria-hidden="true">
        <span v-for="(row, index) in drawn.rows" :key="index" class="flex items-center gap-1">
          <span class="h-[5px] w-[2px] shrink-0 rounded-full" :style="{ background: row.color }" />
          <span class="h-[2px] w-4 shrink-0 rounded-full bg-(--ui-text-dimmed)/30" />
          <span class="h-[2px] rounded-full bg-(--ui-text-dimmed)/45" :style="{ width: `${row.text}%` }" />
        </span>
      </div>
      <div v-else class="flex min-h-0 w-full flex-1 flex-col justify-end gap-[3px]" aria-hidden="true">
        <span v-for="(row, index) in drawn.rows" :key="index" class="flex items-center gap-1">
          <span class="h-[2px] rounded-full bg-(--ui-text-dimmed)/40" :style="{ width: `${row.label * 0.5}%` }" />
          <span class="ml-auto h-[3px] w-2/5 overflow-hidden rounded-full bg-(--ui-bg-accented)">
            <span class="block h-full rounded-full" :style="{ width: `${row.value}%`, background: row.color }" />
          </span>
        </span>
      </div>
    </div>
  </div>
  <div v-else class="flex h-full items-center justify-center rounded-[3px] border border-dashed border-(--ui-border-accented) text-xs text-(--ui-text-dimmed)">Empty</div>
</template>

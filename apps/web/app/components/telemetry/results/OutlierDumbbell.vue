<script setup lang="ts">
import type { OutlierDimension, OutliersResult, OutlierValue } from "@loglane/telemetry/query";
import { useChartPalette } from "~/composables/useChartPalette";
import { dumbbellRows } from "~/utils/outliers";

// One field of an Outliers comparison as a dumbbell per value, on a shared 0–100% axis: blue is the value's
// share of the baseline, orange its share of the selection, the line between them tinted by which way it
// moved. A card draws the few values that moved most; `expanded` (the field's own window) draws every
// value, taller, with the counts behind the shares. `canFilter` marks the rows a click filters to.
const props = defineProps<{ dimension: OutlierDimension; result: OutliersResult | null; expanded?: boolean; canFilter?: (item: OutlierValue) => boolean }>();
const emit = defineEmits<{ filter: [item: OutlierValue] }>();

const { color } = useChartPalette();
const SELECTION = computed(() => color(1));
const BASELINE = computed(() => color(0));

const rows = computed(() => dumbbellRows(props.dimension, props.expanded ? Number.POSITIVE_INFINITY : 6));
const grid = computed(() => (props.expanded ? "grid-cols-[minmax(0,16rem)_minmax(0,1fr)_6rem_9rem]" : "grid-cols-[minmax(0,7rem)_minmax(0,1fr)_5.5rem]"));

const percent = (share: number) => (share === 0 ? "0%" : share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`);
const count = (n: number) => n.toLocaleString("en-US");
// A row's hover card: the counts behind its two shares, each beside its dot's colour, and how far it moved.
function details(item: OutlierValue) {
  const sides = [
    { label: "Selection", color: SELECTION.value, n: item.selection, total: props.result?.selection.sampled, share: item.selectionShare },
    { label: "Baseline", color: BASELINE.value, n: item.baseline, total: props.result?.baseline.sampled, share: item.baselineShare },
  ];
  const ratio = item.baselineShare > 0 ? item.selectionShare / item.baselineShare : null;
  const change =
    item.selectionShare === item.baselineShare
      ? "Same share in both"
      : ratio === null
        ? "Only in the selection"
        : item.selectionShare === 0
          ? "Only in the baseline"
          : ratio >= 1
            ? `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}× more common in the selection`
            : `${1 / ratio >= 10 ? Math.round(1 / ratio) : (1 / ratio).toFixed(1)}× less common in the selection`;
  return { sides, change };
}
function line(item: OutlierValue) {
  const lo = Math.min(item.selectionShare, item.baselineShare) * 100;
  const hi = Math.max(item.selectionShare, item.baselineShare) * 100;
  const up = item.selectionShare >= item.baselineShare;
  return { left: `${lo}%`, width: `${hi - lo}%`, backgroundColor: `color-mix(in oklab, ${up ? SELECTION.value : BASELINE.value} 45%, transparent)` };
}
const filterable = (item: OutlierValue) => props.canFilter?.(item) ?? false;
</script>

<template>
  <div>
    <div class="grid items-center gap-x-3 text-[10px] text-(--ui-text-dimmed)" :class="[grid, expanded ? 'mt-1 text-xs' : 'mt-2']">
      <span>{{ expanded ? "Value" : "" }}</span>
      <span class="relative mx-1.5 h-3 font-mono tabular-nums"><span class="absolute left-0 -translate-x-1/2">0%</span><span class="absolute left-1/2 -translate-x-1/2">50%</span><span class="absolute right-0 translate-x-1/2">100%</span></span>
      <span :class="expanded && 'text-right'">{{ expanded ? "Share" : "" }}</span>
      <span v-if="expanded" class="text-right">Events</span>
    </div>
    <ul class="mt-1 flex flex-col">
      <li v-for="item in rows" :key="item.value">
        <UTooltip :delay-duration="150" :content="{ side: 'left', align: 'center', sideOffset: 8 }" :ui="{ content: 'h-auto max-w-80 flex-col items-stretch gap-2 px-3 py-2.5' }">
          <component
            :is="filterable(item) ? 'button' : 'div'"
            type="button"
            class="grid w-full items-center gap-x-3 rounded px-0 text-left"
            :class="[grid, expanded ? 'h-8' : 'h-6', filterable(item) && 'cursor-pointer hover:bg-(--ui-bg-elevated)']"
            @click="filterable(item) && emit('filter', item)"
          >
            <span class="min-w-0 truncate font-mono" :class="[expanded ? 'text-sm' : 'text-xs', item.value.startsWith('(') ? 'text-(--ui-text-dimmed)' : 'text-(--ui-text)']">{{ item.value }}</span>
            <!-- Inset so a dot at 0% or 100% is drawn whole. -->
            <span class="relative mx-1.5 h-full">
              <span class="absolute inset-x-0 top-1/2 h-px bg-(--ui-border)" />
              <span class="absolute top-1/2 left-1/2 h-3 w-px -translate-y-1/2 bg-(--ui-border)" />
              <span class="absolute top-1/2 -translate-y-1/2 rounded-full" :class="expanded ? 'h-1' : 'h-[3px]'" :style="line(item)" />
              <span
                class="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-(--ui-bg)"
                :class="expanded ? 'size-3' : 'size-2.5'"
                :style="{ left: `${item.baselineShare * 100}%`, backgroundColor: BASELINE }"
              />
              <span
                class="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-(--ui-bg)"
                :class="expanded ? 'size-3' : 'size-2.5'"
                :style="{ left: `${item.selectionShare * 100}%`, backgroundColor: SELECTION }"
              />
            </span>
            <span class="shrink-0 text-right font-mono whitespace-nowrap tabular-nums" :class="expanded ? 'text-xs' : 'text-[11px]'">
              <span :style="{ color: BASELINE }">{{ percent(item.baselineShare) }}</span>
              <span class="text-(--ui-text-dimmed)"> → </span>
              <span :style="{ color: SELECTION }">{{ percent(item.selectionShare) }}</span>
            </span>
            <span v-if="expanded" class="text-right font-mono text-xs whitespace-nowrap text-(--ui-text-muted) tabular-nums">
              <span :style="{ color: BASELINE }">{{ count(item.baseline) }}</span>
              <span class="text-(--ui-text-dimmed)"> → </span>
              <span :style="{ color: SELECTION }">{{ count(item.selection) }}</span>
            </span>
          </component>
          <template #content>
            <p class="truncate font-mono text-xs text-(--ui-text-highlighted)">{{ item.value }}</p>
            <div class="flex flex-col gap-1">
              <div v-for="side in details(item).sides" :key="side.label" class="flex items-center gap-2 text-xs">
                <span class="size-2 shrink-0 rounded-full" :style="{ backgroundColor: side.color }" />
                <span class="w-16 text-(--ui-text-muted)">{{ side.label }}</span>
                <span class="ml-auto font-mono tabular-nums text-(--ui-text)">{{ count(side.n) }}<span v-if="side.total !== undefined" class="text-(--ui-text-dimmed)"> / {{ count(side.total) }}</span></span>
                <span class="w-10 text-right font-mono tabular-nums" :style="{ color: side.color }">{{ percent(side.share) }}</span>
              </div>
            </div>
            <p class="text-xs text-(--ui-text-muted)">{{ details(item).change }}</p>
            <p v-if="filterable(item)" class="border-t border-(--ui-border) pt-2 text-xs text-(--ui-text-dimmed)">Click to filter the query to this value</p>
          </template>
        </UTooltip>
      </li>
    </ul>
  </div>
</template>

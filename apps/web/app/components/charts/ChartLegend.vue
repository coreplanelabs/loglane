<script setup lang="ts">
import { useSeriesHighlight } from "~/composables/useSeriesHighlight";

export interface ChartLegendItem {
  name: string;
  color: string;
  value?: string;
  /** The series' group signature: with one, hovering the entry highlights the series, and another series' highlight fades it. */
  key?: string;
}

// The first few series, then "+ N more" to show the rest. Hovering an entry lights its series up on the
// chart (and on the table under it, where the page shares the highlight).
const props = withDefaults(defineProps<{ items: ChartLegendItem[]; limit?: number }>(), { limit: 6 });

const highlight = useSeriesHighlight();
const expanded = ref(false);
watch(
  () => props.items.length,
  () => (expanded.value = false),
);
const shown = computed(() => (expanded.value || props.items.length <= props.limit + 1 ? props.items : props.items.slice(0, props.limit)));
const hidden = computed(() => props.items.length - shown.value.length);
const dimmed = (item: ChartLegendItem) => highlight.value !== null && item.key !== undefined && item.key !== highlight.value;
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
    <div
      v-for="(item, index) in shown"
      :key="`${index}:${item.name}`"
      class="flex max-w-48 min-w-0 items-center gap-2 transition-opacity"
      :class="dimmed(item) && 'opacity-35'"
      @pointerenter="item.key !== undefined && (highlight = item.key)"
      @pointerleave="item.key !== undefined && highlight === item.key && (highlight = null)"
    >
      <div class="w-1 shrink-0 rounded-full" :class="item.value ? 'h-7' : 'h-3.5'" :style="{ backgroundColor: item.color }" />
      <div class="min-w-0 text-left" :title="item.value ? `${item.name}\n${item.value}` : item.name">
        <div class="truncate text-xs">{{ item.name }}</div>
        <div v-if="item.value" class="truncate text-xs text-(--ui-text-muted)">{{ item.value }}</div>
      </div>
    </div>
    <button v-if="hidden > 0" type="button" class="h-5 text-xs text-(--ui-text-muted) hover:text-(--ui-text)" @click="expanded = true">+ {{ hidden }} more</button>
    <button v-else-if="expanded" type="button" class="h-5 text-xs text-(--ui-text-muted) hover:text-(--ui-text)" @click="expanded = false">Show less</button>
  </div>
</template>

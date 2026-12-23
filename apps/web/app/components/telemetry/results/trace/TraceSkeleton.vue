<script setup lang="ts">
// Stands in for a trace while its spans load: span rows shaped like a waterfall, each bar a little to the
// right of its parent's, so the panel keeps its layout and does not jump when the spans arrive.
withDefaults(defineProps<{ header?: boolean; rows?: number }>(), { header: false, rows: 8 });

// Fixed offsets and widths (percent of the timeline) so every render looks the same.
const BARS: Array<{ indent: number; left: number; width: number }> = [
  { indent: 0, left: 0, width: 100 },
  { indent: 1, left: 2, width: 62 },
  { indent: 2, left: 4, width: 18 },
  { indent: 2, left: 24, width: 34 },
  { indent: 3, left: 26, width: 12 },
  { indent: 1, left: 66, width: 30 },
  { indent: 2, left: 68, width: 14 },
  { indent: 2, left: 84, width: 10 },
  { indent: 1, left: 30, width: 22 },
  { indent: 2, left: 32, width: 8 },
];
</script>

<template>
  <div class="flex flex-col gap-4" role="status" aria-label="Loading the trace">
    <div v-if="header" class="flex flex-col gap-2 px-2">
      <USkeleton class="h-6 w-72" />
      <div class="flex gap-4">
        <USkeleton class="h-4 w-24" />
        <USkeleton class="h-4 w-16" />
        <USkeleton class="h-4 w-20" />
        <USkeleton class="h-4 w-28" />
      </div>
    </div>
    <div class="flex flex-col">
      <div v-for="(bar, index) in BARS.slice(0, rows)" :key="index" class="flex h-8 items-center gap-3 border-b border-(--ui-border) px-2">
        <div class="flex w-64 shrink-0 items-center gap-2" :style="{ paddingLeft: `${bar.indent * 14}px` }">
          <USkeleton class="size-4 shrink-0 rounded-sm" />
          <USkeleton class="h-3.5" :style="{ width: `${120 - bar.indent * 14}px` }" />
        </div>
        <div class="relative h-3 flex-1">
          <USkeleton class="absolute inset-y-0" :style="{ left: `${bar.left}%`, width: `${bar.width}%` }" />
        </div>
      </div>
    </div>
  </div>
</template>

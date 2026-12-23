<script setup lang="ts">
// Panels edge to edge in a grid with no gaps: every cell draws a hairline on its right and bottom, and the grid
// runs one pixel past its box on the right, where that last line is clipped, so neighbours share one line and
// nothing doubles at the window edge. `cols` picks a responsive column count; `grid-class` takes any other
// grid classes (literal Tailwind classes, e.g. "grid-cols-1 lg:grid-cols-[2fr_1fr]"). A cell spans columns with
// its own class (`class="md:col-span-2"`). `top` adds a hairline above the first row, for a grid that does not
// sit under a bordered header.
const props = withDefaults(defineProps<{ cols?: 1 | 2 | 3 | 4 | 6; gridClass?: string; top?: boolean }>(), { cols: 2, gridClass: undefined, top: false });

const COLS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 md:grid-cols-2",
  3: "grid-cols-1 md:grid-cols-2 xl:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4",
  6: "grid-cols-2 md:grid-cols-3 xl:grid-cols-6",
};
const columns = computed(() => props.gridClass ?? COLS[props.cols]);
</script>

<template>
  <div class="min-w-0 shrink-0 overflow-hidden" :class="top && 'border-t border-(--ui-border)'">
    <div class="-mr-px grid [&>*]:border-r [&>*]:border-b [&>*]:border-(--ui-border)" :class="columns">
      <slot />
    </div>
  </div>
</template>

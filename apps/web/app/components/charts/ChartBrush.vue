<script setup lang="ts">
import { MIN_DRAG_PX, type PlotRect } from "~/utils/chart-brush";

// Wraps a chart so a click and drag across its plot selects a span: the selection is shaded while the
// mouse is held, and on release `select` gets the start and end x, in pixels from the wrapper's left
// edge. The chart turns those into times. Hover (crosshair, tooltips) still reaches the chart underneath.
// With `pointable`, a click (no drag) inside the plot emits `point` with where it landed, in pixels from
// the wrapper's top left and in viewport pixels, for the chart's menu.
const props = defineProps<{ plot: PlotRect; enabled: boolean; pointable?: boolean }>();
const emit = defineEmits<{ select: [x0: number, x1: number]; point: [x: number, y: number, clientX: number, clientY: number] }>();

const root = ref<HTMLElement | null>(null);
const start = ref<number | null>(null);
const current = ref<number | null>(null);

const clamp = (x: number) => Math.min(Math.max(x, props.plot.left), props.plot.left + props.plot.width);
const localX = (event: MouseEvent) => event.clientX - (root.value?.getBoundingClientRect().left ?? 0);

function onMouseDown(event: MouseEvent) {
  if (!props.enabled || event.button !== 0 || props.plot.width <= 0 || !root.value) return;
  const rect = root.value.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  if (x < props.plot.left || x > props.plot.left + props.plot.width || y < props.plot.top || y > props.plot.top + props.plot.height) return;
  event.preventDefault();
  start.value = x;
  current.value = x;
  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", onMouseUp, { once: true });
}

function onMouseMove(event: MouseEvent) {
  current.value = clamp(localX(event));
}

function onMouseUp(event: MouseEvent) {
  window.removeEventListener("mousemove", onMouseMove);
  const x0 = start.value;
  const x1 = clamp(localX(event));
  start.value = null;
  current.value = null;
  if (x0 === null || Math.abs(x1 - x0) < MIN_DRAG_PX) return;
  // A drag that ends on a point must not also click it (the trace scatter opens a trace on click).
  // The click, if any, fires right after this mouseup, so the guard is gone by the next task.
  window.addEventListener("click", stopClick, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", stopClick, { capture: true }), 0);
  emit("select", x0, x1);
}
const stopClick = (click: Event) => click.stopPropagation();

onBeforeUnmount(() => window.removeEventListener("mousemove", onMouseMove));

function onClick(event: MouseEvent) {
  if (!props.pointable || props.plot.width <= 0 || !root.value) return;
  const rect = root.value.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  if (x < props.plot.left || x > props.plot.left + props.plot.width || y < props.plot.top || y > props.plot.top + props.plot.height) return;
  emit("point", x, y, event.clientX, event.clientY);
}

const selection = computed(() => {
  if (start.value === null || current.value === null || Math.abs(current.value - start.value) < MIN_DRAG_PX) return null;
  return { left: `${Math.min(start.value, current.value)}px`, width: `${Math.abs(current.value - start.value)}px`, top: `${props.plot.top}px`, height: `${props.plot.height}px` };
});
</script>

<template>
  <div ref="root" class="relative" :class="enabled ? 'cursor-crosshair select-none' : pointable ? 'cursor-pointer' : ''" @mousedown="onMouseDown" @click="onClick">
    <slot />
    <div v-if="selection" class="pointer-events-none absolute border-x border-(--ui-primary)/60 bg-(--ui-primary)/10" :style="selection" />
  </div>
</template>

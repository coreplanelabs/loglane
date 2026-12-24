<script setup lang="ts">
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type Position } from "@vue-flow/core";

// One call edge: a step line with rounded corners, ending in a small arrowhead. Its label shows
// only when the page asks for it, at the end it names, so labels never pile up at a fan-out.
export type MapEdgeData = { label: string; stroke: string; labelColor?: string; width: number; opacity: number; labelAt: "source" | "target" | null };

defineOptions({ inheritAttrs: false });
const props = defineProps<{
  id: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
  data: MapEdgeData;
}>();

const ARROW = 6;
const path = computed(
  () =>
    getSmoothStepPath({
      sourceX: props.sourceX,
      sourceY: props.sourceY,
      sourcePosition: props.sourcePosition,
      targetX: props.targetX - ARROW,
      targetY: props.targetY,
      targetPosition: props.targetPosition,
      borderRadius: 10,
      offset: 16,
    })[0],
);
const arrow = computed(() => {
  const { targetX: x, targetY: y } = props;
  const half = ARROW * 0.6;
  return `M ${x - ARROW} ${y - half} L ${x} ${y} L ${x - ARROW} ${y + half} Z`;
});
const labelStyle = computed(() =>
  props.data.labelAt === "source"
    ? { transform: `translate(${props.sourceX + 8}px, ${props.sourceY}px) translate(0, -50%)` }
    : { transform: `translate(${props.targetX - ARROW - 6}px, ${props.targetY}px) translate(-100%, -50%)` },
);
</script>

<template>
  <!-- `fill` is inline because the PNG export copies no stylesheet rules into an SVG. -->
  <BaseEdge
    :id="id"
    :path="path"
    :interaction-width="14"
    :style="{ fill: 'none', stroke: data.stroke, strokeWidth: data.width, opacity: data.opacity, transition: 'opacity 150ms, stroke 150ms' }"
  />
  <path :d="arrow" :style="{ fill: data.stroke, opacity: data.opacity, transition: 'opacity 150ms' }" />
  <EdgeLabelRenderer v-if="data.labelAt">
    <div
      class="nodrag nopan pointer-events-none absolute top-0 left-0 rounded-sm border border-(--ui-border) bg-(--ui-bg) px-1 py-px font-mono text-[10px] whitespace-nowrap tabular-nums text-(--ui-text-muted)"
      :style="{ ...labelStyle, color: data.labelColor }"
    >
      {{ data.label }}
    </div>
  </EdgeLabelRenderer>
</template>

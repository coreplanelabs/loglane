<script setup lang="ts">
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type Position } from "@vue-flow/core";

// A step line between two nodes, with how many calls it stands for. The label is drawn above every line, so another
// edge never crosses it.
defineOptions({ inheritAttrs: false });
const props = defineProps<{
  id: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
  markerEnd: string;
  data: { count: number };
}>();

const step = computed(() => getSmoothStepPath(props));
</script>

<template>
  <!-- The PNG export copies inline styles but no stylesheet rules into an SVG: without `fill` here, the line exports as a black shape. -->
  <BaseEdge :id="id" :path="step[0]" :marker-end="markerEnd" :style="{ fill: 'none', stroke: 'var(--ui-border-accented)', strokeWidth: 1.4 }" />
  <EdgeLabelRenderer v-if="data.count > 1">
    <div
      class="nodrag nopan pointer-events-none absolute top-0 left-0 rounded-[5px] border border-(--ui-border) bg-(--ui-bg-elevated) px-1.5 py-0.5 text-[11px] leading-none font-medium text-(--ui-text-highlighted)"
      :style="{ transform: `translate(${step[1]}px, ${step[2]}px) translate(-50%, -50%)` }"
    >
      {{ data.count }}x
    </div>
  </EdgeLabelRenderer>
</template>

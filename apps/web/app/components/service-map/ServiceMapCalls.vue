<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import { Icon } from "~/components/ui/icon";
import { ArrowDownLeftIcon, ArrowUpRightIcon } from "~/utils/icons";
import { formatMs, formatPercent, formatRate, HEALTH_COLORS, healthOf, type MapEdge, type MapNode } from "~/utils/services-types";
import NodeIcon from "./NodeIcon.vue";

// A node's callers ("Called by") or callees ("Calls"), each with its call rate, error rate and average duration.
// The hover card lists the busiest few; the side panel lists all of them and makes the names pickable.
const props = withDefaults(
  defineProps<{
    direction: "in" | "out";
    edges: MapEdge[];
    nameOf: (id: string) => string;
    // The node at an edge's other end, for its logo or type icon.
    nodeOf?: (id: string) => MapNode | undefined;
    colorByHealth?: boolean;
    pickable?: boolean;
    size?: "xs" | "sm";
  }>(),
  { colorByHealth: true, pickable: false, size: "xs" },
);
const emit = defineEmits<{ pick: [id: string] }>();

const title = computed(() => (props.direction === "in" ? "Called by" : "Calls"));
const icon = computed(() => (props.direction === "in" ? ArrowDownLeftIcon : ArrowUpRightIcon));
const other = (edge: MapEdge) => (props.direction === "in" ? edge.source : edge.target);
const iconProps = (id: string) => {
  const node = props.nodeOf?.(id);
  return node ? { type: node.type, name: node.name, system: node.system, language: node.language } : { type: "service" as const, name: id };
};
const errorStyle = (edge: MapEdge) => {
  const health = healthOf(edge.errorRate);
  return props.colorByHealth && health !== "healthy" ? { color: HEALTH_COLORS[health] } : undefined;
};
</script>

<template>
  <div class="flex flex-col gap-1" :class="size === 'sm' ? 'text-sm' : 'text-xs'">
    <p class="flex items-center gap-1.5 text-(--ui-text-muted)" :class="size === 'sm' ? 'text-xs font-medium' : ''">
      <Icon :icon="icon" class="size-3.5 shrink-0" />{{ title }}
      <span v-if="size === 'sm'" class="font-mono tabular-nums text-(--ui-text-dimmed)">{{ edges.length }}</span>
    </p>
    <p v-if="edges.length === 0" class="text-xs text-(--ui-text-dimmed)">Nothing in the sample</p>
    <div v-for="edge in edges" :key="edge.id" class="flex items-center justify-between gap-3">
      <span class="flex min-w-0 items-center gap-1.5">
        <NodeIcon v-if="nodeOf?.(other(edge))" v-bind="iconProps(other(edge))" />
      <button v-if="pickable" type="button" class="truncate text-left text-(--ui-text) hover:underline" @click="emit('pick', other(edge))">{{ nameOf(other(edge)) }}</button>
      <span v-else class="truncate">{{ nameOf(other(edge)) }}</span>
      </span>
      <span class="shrink-0 font-mono text-[11px] tabular-nums text-(--ui-text-muted)">
        <Quantity :text="formatRate(edge.perMinute)" /> · <Quantity :style="errorStyle(edge)" :text="formatPercent(edge.errorRate)" /> · <Quantity :text="formatMs(edge.avgDurationMs)" />
      </span>
    </div>
  </div>
</template>

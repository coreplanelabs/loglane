<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import { Handle, Position } from "@vue-flow/core";
import SpanLogo from "~/components/telemetry/results/trace/SpanLogo.vue";
import { Icon } from "~/components/ui/icon";
import { MAP_NODE_ICONS, mapNodeMetrics } from "~/utils/service-map";
import { formatMs, formatPercent, formatRate, HEALTH_COLORS, MAP_NODE_HEIGHT, MAP_NODE_WIDTH, type MapEdge, type MapNode, NODE_TYPE_LABELS } from "~/utils/services-types";
import { ActivityIcon, Timer02Icon, TriangleAlertIcon } from "~/utils/icons";
import { languageLogo, languageName, mapNodeLogo } from "~/utils/telemetry/span-identity";
import ServiceMapCalls from "./ServiceMapCalls.vue";
import ServiceMapMetrics from "./ServiceMapMetrics.vue";

// One box on the service map: a neutral card with its logo or type icon, name and numbers. Health is the
// small dot, and the error rate's colour when it is past the healthy line; nothing else is tinted.
// Hovering it shows the detail: every metric (the same list as the side panel) and the busiest callers and callees.
const props = defineProps<{ node: MapNode; selected: boolean; dimmed: boolean; colorByHealth: boolean; nodes: MapNode[]; edges: MapEdge[] }>();
const dot = computed(() => (props.colorByHealth ? HEALTH_COLORS[props.node.health] : "var(--ui-text-dimmed)"));
const errorColor = computed(() => (props.colorByHealth && props.node.health !== "healthy" ? HEALTH_COLORS[props.node.health] : undefined));
// A service's language logo (Node.js, Go…); Redis, Postgres, Stripe…: the product's logo where the package has
// one; else the node type's icon.
const logo = computed(() => languageLogo(props.node.language) ?? mapNodeLogo(props.node.type, props.node.name, props.node.system));
// Under the name: what it is, then its language or system.
const subtitle = computed(() => [NODE_TYPE_LABELS[props.node.type], languageName(props.node.language) ?? props.node.system].filter(Boolean).join(" · "));

// Its traffic over the window, as a filled line scaled to its own peak.
const SPARK = { width: 240, height: 28 };
const spark = computed(() => {
  const values = props.node.series ?? [];
  if (values.length < 2 || !values.some((value) => value > 0)) return null;
  const max = Math.max(...values);
  const step = SPARK.width / (values.length - 1);
  const points = values.map((value, index) => `${(index * step).toFixed(1)},${(SPARK.height - 1 - (value / max) * (SPARK.height - 4)).toFixed(1)}`);
  return { line: `M${points.join(" L")}`, area: `M0,${SPARK.height} L${points.join(" L")} L${SPARK.width},${SPARK.height} Z` };
});
const sparkColor = computed(() => errorColor.value ?? "var(--ui-success)");

const nodeOf = (id: string) => props.nodes.find((node) => node.id === id);
const nameOf = (id: string) => nodeOf(id)?.name ?? id;
const busiest = (edges: MapEdge[]) => [...edges].sort((a, b) => b.callCount - a.callCount).slice(0, 4);
const callers = computed(() => busiest(props.edges.filter((edge) => edge.target === props.node.id)));
const callees = computed(() => busiest(props.edges.filter((edge) => edge.source === props.node.id)));
const metrics = computed(() => mapNodeMetrics(props.node, props.edges, props.colorByHealth));
</script>

<template>
  <UPopover mode="hover" :open-delay="350" :close-delay="100" :content="{ side: 'top', sideOffset: 8 }">
    <div
      class="relative flex cursor-pointer flex-col justify-center gap-2.5 rounded-lg border bg-(--ui-bg) px-3.5 py-3 transition-[opacity,border-color,box-shadow] duration-150"
      :class="[selected ? 'border-(--ui-primary) shadow-[0_0_0_1px_var(--ui-primary)]' : 'border-(--ui-border-accented) hover:border-(--ui-text-dimmed)', dimmed ? 'opacity-30' : '']"
      :style="{ width: `${MAP_NODE_WIDTH}px`, height: `${MAP_NODE_HEIGHT}px` }"
    >
      <Handle type="target" :position="Position.Left" class="opacity-0!" />
      <div class="flex min-w-0 items-center gap-2.5">
        <span class="flex size-8 shrink-0 items-center justify-center rounded-md border border-(--ui-border) bg-(--ui-bg-elevated)">
          <SpanLogo v-if="logo" :logo="logo" size="sm" />
          <Icon v-else :icon="MAP_NODE_ICONS[node.type]" class="size-4 text-(--ui-text-muted)" />
        </span>
        <div class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-sm font-medium text-(--ui-text-highlighted)">{{ node.name }}</span>
          <span class="truncate text-xs text-(--ui-text-muted)">{{ subtitle }}</span>
        </div>
        <span class="size-2 shrink-0 self-start rounded-full" :style="{ backgroundColor: dot }" />
      </div>
      <svg v-if="spark" :viewBox="`0 0 ${SPARK.width} ${SPARK.height}`" preserveAspectRatio="none" class="h-7 w-full" aria-hidden="true">
        <path :d="spark.area" :fill="sparkColor" fill-opacity="0.15" />
        <path :d="spark.line" fill="none" :stroke="sparkColor" stroke-width="1.25" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
      </svg>
      <div v-else class="h-7 border-b border-dashed border-(--ui-border)" aria-hidden="true" />
      <p class="flex items-center gap-3.5 text-xs leading-none text-(--ui-text-dimmed)">
        <span class="flex items-center gap-1" title="Calls">
          <Icon :icon="ActivityIcon" class="size-3.5" /><Quantity :text="formatRate(node.perMinute)" class="font-mono tabular-nums text-(--ui-text-highlighted)" />
        </span>
        <span class="flex items-center gap-1" title="Errors">
          <Icon :icon="TriangleAlertIcon" class="size-3.5" /><span class="font-mono tabular-nums" :style="{ color: errorColor ?? 'var(--ui-text-highlighted)' }"><Quantity :text="formatPercent(node.errorRate)" /></span>
        </span>
        <span class="flex items-center gap-1" title="p90 latency">
          <Icon :icon="Timer02Icon" class="size-3.5" /><Quantity :text="formatMs(node.p90Ms ?? node.avgDurationMs)" class="font-mono tabular-nums text-(--ui-text-highlighted)" />
        </span>
      </p>
      <Handle type="source" :position="Position.Right" class="opacity-0!" />
    </div>

    <template #content>
      <div class="flex w-72 flex-col gap-3 p-3 text-xs">
        <p class="text-(--ui-text-muted)">{{ NODE_TYPE_LABELS[node.type] }}{{ node.system ? ` · ${node.system}` : "" }}</p>
        <ServiceMapMetrics :metrics="metrics" />
        <ServiceMapCalls direction="in" :edges="callers" :name-of="nameOf" :node-of="nodeOf" :color-by-health="colorByHealth" />
        <ServiceMapCalls direction="out" :edges="callees" :name-of="nameOf" :node-of="nodeOf" :color-by-health="colorByHealth" />
        <p class="text-(--ui-text-dimmed)">Click for the details panel.</p>
      </div>
    </template>
  </UPopover>
</template>

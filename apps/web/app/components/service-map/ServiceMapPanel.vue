<script setup lang="ts">
import TimeSeriesChart from "~/components/charts/TimeSeriesChart.vue";
import PanelHeader from "~/components/PanelHeader.vue";
import ResizeHandle from "~/components/ResizeHandle.vue";
import SpanLogo from "~/components/telemetry/results/trace/SpanLogo.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useResizablePanel } from "~/composables/useResizablePanel";
import { useServiceCharts } from "~/composables/useServiceCharts";
import { AlertCircleIcon, ChartLineIcon, PlusIcon, ScanIcon, ServerIcon, XIcon } from "~/utils/icons";
import { siblingIds } from "~/utils/panel-links";
import { MAP_NODE_ICONS, mapNodeMetrics } from "~/utils/service-map";
import { exploreLink, type MapEdge, type MapNode, NODE_TYPE_LABELS, serviceQuery } from "~/utils/services-types";
import { mapNodeLogo } from "~/utils/telemetry/span-identity";
import { defaultExplorerQuery, encodeExplorerQuery, type ExplorerQuery, type TimeRange } from "~/utils/telemetry/query";
import ServiceMapCalls from "./ServiceMapCalls.vue";
import ServiceMapMetrics from "./ServiceMapMetrics.vue";
const wp = useWorkspacePath();

// The selected node: every number the hover card shows (from the same list), a service's three charts (the
// same ones as its service page), its callers and callees. Actions live in the header's menu and in one quiet
// row of ghost buttons under it; nothing in the panel is a primary button.
const props = defineProps<{
  node: MapNode;
  nodes: MapNode[];
  edges: MapEdge[];
  range: TimeRange;
  routeRange: Record<string, string>;
  colorByHealth: boolean;
  // The services the map is focused on, for the add/remove focus action.
  focus: string[];
  // Inside a slideover (a service page): it fills it, and the map-only actions (focus) are gone.
  embedded?: boolean;
  // The nodes back and forward step through, when not every node of the map (a service's called nodes).
  steps?: MapNode[];
}>();
const emit = defineEmits<{ close: []; focus: [id: string]; toggleFocus: [id: string]; select: [id: string] }>();

const byId = computed(() => new Map(props.nodes.map((node) => [node.id, node])));
const byCalls = (edges: MapEdge[]) => [...edges].sort((a, b) => b.callCount - a.callCount);
const incoming = computed(() => byCalls(props.edges.filter((edge) => edge.target === props.node.id)));
const outgoing = computed(() => byCalls(props.edges.filter((edge) => edge.source === props.node.id)));
const metrics = computed(() => mapNodeMetrics(props.node, props.edges, props.colorByHealth));
const isService = computed(() => props.node.type === "service");
const focused = computed(() => props.focus.includes(props.node.id));

// A service's charts, as on its service page; external nodes have none.
const service = computed(() => (isService.value ? props.node.name : null));
const { summary, error: chartsError, basis, charts, markers, load: loadCharts, reset: resetCharts } = useServiceCharts(service, () => props.range);
watch(
  [service, () => props.range],
  ([next], [previous]) => {
    if (next !== previous) resetCharts();
    void loadCharts();
  },
  { immediate: true, deep: true },
);

// An external node's calls are client spans of its callers that name it.
const exploreQuery = computed<ExplorerQuery>(() => {
  if (isService.value) return serviceQuery(props.node.name, basis.value, "requests", props.range);
  return {
    ...defaultExplorerQuery(),
    range: props.range,
    filters: [
      { key: "$metadata.type", type: "string", operation: "eq", value: "span" },
      { key: "$span.targetType", type: "string", operation: "eq", value: props.node.type },
      { key: "$span.target", type: "string", operation: "eq", value: props.node.name },
    ],
    groupBys: [{ type: "string", value: "$metadata.service" }],
  };
});
const openService = () => void navigateTo(wp({ path: `/services/${encodeURIComponent(props.node.name)}`, query: props.routeRange }));
const openExplore = () => void navigateTo(wp(exploreLink(exploreQuery.value, encodeExplorerQuery)));

// Drag the panel's left edge to resize it; the width is remembered.
const resizer = useResizablePanel("service-map-panel-width", 360);
const { panel, style } = resizer;
const logo = computed(() => mapNodeLogo(props.node.type, props.node.name, props.node.system));
const nameOf = (id: string) => byId.value.get(id)?.name ?? id;

// Back and forward step through the map's nodes; the selected node is in the URL (?node=), so Share
// copies the page's own address.
const neighbours = computed(() => siblingIds(props.steps ?? props.nodes, props.node.id, (node) => node.id));
const route = useRoute();
const menu = computed(() => [
  [
    ...(isService.value ? [{ label: "Open service page", icon: ServerIcon, onSelect: openService }] : []),
    { label: "Open in Explorer", icon: ChartLineIcon, onSelect: openExplore },
  ],
  isService.value && !props.embedded
    ? [
        { label: "Focus on this service", icon: ScanIcon, onSelect: () => emit("focus", props.node.id) },
        ...(props.focus.length && !focused.value ? [{ label: "Add to focus", icon: PlusIcon, onSelect: () => emit("toggleFocus", props.node.id) }] : []),
        ...(focused.value ? [{ label: "Remove from focus", icon: XIcon, onSelect: () => emit("toggleFocus", props.node.id) }] : []),
      ]
    : [],
]);

const SECTION = "flex flex-col gap-3 px-4 py-4 sm:px-5";
</script>

<template>
  <component
    :is="embedded ? 'div' : 'aside'"
    ref="panel"
    class="relative flex flex-col bg-(--ui-bg)"
    :class="embedded ? 'h-full min-h-0 w-full' : 'shrink-0 border-l border-(--ui-border)'"
    :style="embedded ? undefined : style"
  >
    <ResizeHandle v-if="!embedded" :resizer="resizer" label="Resize the node details" />
    <PanelHeader
      class="shrink-0"
      :can-previous="!!neighbours.previous"
      :can-next="!!neighbours.next"
      previous-label="Previous node"
      next-label="Next node"
      :share-path="route.fullPath"
      :menu="menu"
      @previous="neighbours.previous && emit('select', neighbours.previous)"
      @next="neighbours.next && emit('select', neighbours.next)"
      @close="emit('close')"
    >
      <template #title>
        <p class="flex min-w-0 items-center gap-2">
          <SpanLogo v-if="logo" :logo="logo" size="md" />
          <Icon v-else :icon="MAP_NODE_ICONS[node.type]" class="size-5 shrink-0 text-(--ui-text-muted)" />
          <UTooltip :content="{ side: 'bottom', align: 'start' }" :ui="{ content: 'h-auto max-w-80 py-2 whitespace-normal' }">
            <span class="truncate text-lg font-semibold tracking-tight text-(--ui-text-highlighted)">{{ node.name }}</span>
            <template #content>
              <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 py-0.5 text-xs">
                <dt class="text-(--ui-text-muted)">Name</dt>
                <dd class="font-mono text-(--ui-text-highlighted)">{{ node.name }}</dd>
                <dt class="text-(--ui-text-muted)">Type</dt>
                <dd class="text-(--ui-text-highlighted)">{{ NODE_TYPE_LABELS[node.type] }}</dd>
                <template v-if="node.system">
                  <dt class="text-(--ui-text-muted)">System</dt>
                  <dd class="text-(--ui-text-highlighted)">{{ node.system }}</dd>
                </template>
                <dt class="text-(--ui-text-muted)">Called by</dt>
                <dd class="text-(--ui-text-highlighted)">{{ incoming.length ? incoming.map((edge) => nameOf(edge.source)).join(", ") : "Nothing in the sample" }}</dd>
                <dt class="text-(--ui-text-muted)">Calls</dt>
                <dd class="text-(--ui-text-highlighted)">{{ outgoing.length ? outgoing.map((edge) => nameOf(edge.target)).join(", ") : "Nothing in the sample" }}</dd>
              </dl>
            </template>
          </UTooltip>
        </p>
      </template>
    </PanelHeader>

    <!-- The usual next steps, as buttons on their own row under the title; the "..." menu holds the same and more. -->
    <div class="flex shrink-0 flex-wrap items-center gap-2 border-b border-(--ui-border) px-4 pb-4 sm:px-5">
      <Button v-if="isService" variant="secondary" size="sm" @click="openService"><Icon :icon="ServerIcon" />Service page</Button>
      <Button variant="secondary" size="sm" @click="openExplore"><Icon :icon="ChartLineIcon" />Open in Explorer</Button>
      <Button v-if="isService && !embedded && !(focus.length === 1 && focused)" variant="secondary" size="sm" @click="emit('focus', node.id)"><Icon :icon="ScanIcon" />Focus</Button>
    </div>

    <div class="flex min-h-0 flex-1 flex-col divide-y divide-(--ui-border) overflow-y-auto">
      <section :class="SECTION">
        <ServiceMapMetrics :metrics="metrics" size="sm" />
      </section>

      <section v-if="isService" class="flex flex-col divide-y divide-(--ui-border)">
        <div v-if="chartsError" class="flex items-center gap-2 bg-(--ui-error)/5 px-4 py-3 text-sm text-(--ui-error) sm:px-5">
          <Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ chartsError }}
        </div>
        <template v-else-if="summary === undefined">
          <div v-for="n in 3" :key="n" class="flex flex-col gap-2 px-4 py-4 sm:px-5"><USkeleton class="h-4 w-32" /><USkeleton class="h-[160px] w-full" /></div>
        </template>
        <p v-else-if="summary === null" class="px-4 py-6 text-center text-sm text-(--ui-text-muted) sm:px-5">No spans from {{ node.name }} in this range.</p>
        <template v-else>
          <div v-for="chart in charts" :key="chart.key" class="min-w-0 px-4 py-4 sm:px-5">
            <TimeSeriesChart bare :title="chart.title" :tone="chart.key === 'errors' ? 'error' : undefined" :data="chart.data" :y-label="chart.yLabel" :height="160" :markers="markers" :share-query="chart.query" :share-title="`${chart.title} · ${node.name}`" />
          </div>
        </template>
      </section>

      <section :class="SECTION">
        <ServiceMapCalls direction="in" :edges="incoming" :name-of="nameOf" :node-of="(id: string) => byId.get(id)" :color-by-health="colorByHealth" pickable size="sm" @pick="(id) => (embedded ? emit('select', id) : emit('focus', id))" />
      </section>
      <section :class="SECTION">
        <ServiceMapCalls direction="out" :edges="outgoing" :name-of="nameOf" :node-of="(id: string) => byId.get(id)" :color-by-health="colorByHealth" pickable size="sm" @pick="(id) => (embedded ? emit('select', id) : emit('focus', id))" />
      </section>
    </div>
  </component>
</template>

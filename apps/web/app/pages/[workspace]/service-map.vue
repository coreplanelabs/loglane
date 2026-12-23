<script setup lang="ts">
import { getRectOfNodes, useVueFlow, VueFlow } from "@vue-flow/core";
import { toPng } from "html-to-image";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import ServiceMapEdge, { type MapEdgeData } from "~/components/service-map/ServiceMapEdge.vue";
import ServiceMapNode from "~/components/service-map/ServiceMapNode.vue";
import ServiceMapPanel from "~/components/service-map/ServiceMapPanel.vue";
import FilterBar from "~/components/tables/FilterBar.vue";
import FilterMenu from "~/components/tables/FilterMenu.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TimeframePicker from "~/components/telemetry/TimeframePicker.vue";
import { useServicesApi } from "~/composables/api/services";
import { useSettings } from "~/composables/useSettings";
import { getApiError } from "~/utils/api-types";
import { downloadHref, downloadJson, themeBackground } from "~/utils/chart-share";
import { rangeToRouteQuery } from "~/utils/dashboards";
import { AlertCircleIcon, CircleHelpIcon, ExpandIcon, ListFilterIcon, NetworkIcon, RefreshIcon, ServerIcon, Share08Icon, ZoomInIcon, ZoomOutIcon } from "~/utils/icons";
import { type ListFilterProperty, parseListFilter } from "~/utils/list-filters";
import {
  buildMapExport,
  edgeHealth,
  edgeLabel,
  edgeLabelAnchor,
  edgeWeight,
  formatMapFocus,
  MAP_NODE_ICONS,
  mapExportFilename,
  mapShareUrl,
  neighbourhood,
  parseMapUrlState,
} from "~/utils/service-map";
import { focusGraph, HEALTH_COLORS, HEALTH_LABELS, type Health, layoutMap, NODE_TYPE_LABELS, type NodeType, type ServiceMap } from "~/utils/services-types";
import { DEFAULT_RANGE } from "~/utils/telemetry/query";

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Service map · Loglane" });

const route = useRoute();
const router = useRouter();
const toast = useToast();
const servicesApi = useServicesApi();
const { settings, load: loadSettings } = useSettings();

// Focus, hops, health colouring, the selected node and the range all live in the query string, so
// the Share link reopens exactly this view.
const urlState = computed(() => parseMapUrlState(route.query, DEFAULT_RANGE));
// The range follows the user between pages; see usePageTimeRange.
const { range, applyRange } = usePageTimeRange({ fallback: DEFAULT_RANGE, maxDays: () => settings.value?.maxQueryDays });
const routeRange = computed(() => rangeToRouteQuery(range.value));
// A span dragged on one of the side panel's charts becomes the map's range.
provideChartZoom((from, to) => applyRange({ kind: "absolute", from, to }));
const setQuery = (patch: Record<string, string | undefined>) => void router.replace({ query: { ...route.query, ...patch } });

const map = ref<ServiceMap | null>(null);
const failed = ref<string | null>(null);
const loading = ref(false);
let runId = 0;

async function load() {
  const id = ++runId;
  loading.value = true;
  try {
    const next = await servicesApi.map(range.value);
    if (id !== runId) return;
    map.value = next;
    failed.value = null;
  } catch (error) {
    if (id === runId) failed.value = getApiError("Loglane could not build the service map.", error).message;
  } finally {
    if (id === runId) loading.value = false;
  }
}
onMounted(() => void loadSettings());
watch(range, load, { immediate: true, deep: true });

// ---------- controls: focus on services (one or two hops around each), colour by health ----------

// The focus is a list of service node ids; the map draws the union of their neighbourhoods.
const focus = computed(() => urlState.value.focus);
const setFocus = (ids: string[]) => setQuery({ focus: formatMapFocus(ids) });
const hops = computed({ get: () => urlState.value.hops, set: (value: number) => setQuery({ hops: value === 2 ? "2" : undefined }) });
// The map always colours nodes and edges by health; the old `?health=0` switch is gone.
const colorByHealth = true;
const selectedId = computed({ get: () => urlState.value.node, set: (value: string | null) => setQuery({ node: value ?? undefined }) });

const hopItems = [
  { label: "1 hop", value: 1 },
  { label: "2 hops", value: 2 },
];

// The focus is picked with the lists' filter menu and chips: one "Service" filter that takes several values.
// Its raw value is the list-filter form of the focus (ids joined by commas), which is also how the URL holds it.
const FOCUS_KEY = "service";
const focusFilters = computed<Partial<Record<string, string>>>(() => (focus.value.length ? { [FOCUS_KEY]: focus.value.join(",") } : {}));
const focusProperties = computed<ListFilterProperty[]>(() => {
  const services = (map.value?.nodes ?? []).filter((node) => node.type === "service").sort((a, b) => a.name.localeCompare(b.name));
  // A focused id no longer on the map keeps a readable chip so it can be removed.
  const missing = focus.value.filter((id) => !services.some((node) => node.id === id));
  return [
    {
      key: FOCUS_KEY,
      label: "Service",
      icon: ServerIcon,
      plural: "services",
      negatable: false,
      options: [...services.map((node) => ({ value: node.id, label: node.name, icon: ServerIcon })), ...missing.map((id) => ({ value: id, label: id.replace(/^service:/, "") }))],
    },
  ];
});
const onFocusFilter = (_key: string, raw: string) => setFocus(parseListFilter(raw)?.values ?? []);
const filterOpen = ref(false);

const graph = computed(() => focusGraph(map.value?.nodes ?? [], map.value?.edges ?? [], focus.value, hops.value));
const layout = computed(() => layoutMap(graph.value.nodes, graph.value.edges));
const selected = computed(() => map.value?.nodes.find((node) => node.id === selectedId.value) ?? null);

// ---------- hover: light every path through a node, dim the rest ----------

const hoveredNode = ref<string | null>(null);
const hoveredEdge = ref<string | null>(null);
// While exporting, the picture shows the whole map undimmed and without labels.
const exporting = ref(false);
const active = computed(() => (exporting.value ? null : (hoveredNode.value ?? selectedId.value)));
const lit = computed(() => neighbourhood(active.value, graph.value.edges));
const maxCalls = computed(() => Math.max(1, ...graph.value.edges.map((edge) => edge.callCount)));

const flowNodes = computed(() => graph.value.nodes.map((node) => ({ id: node.id, type: "service", position: layout.value.get(node.id) ?? { x: 0, y: 0 }, data: node })));
const flowEdges = computed(() =>
  graph.value.edges.map((edge) => {
    const health = edgeHealth(edge);
    const tinted = colorByHealth && health !== "healthy";
    const weight = edgeWeight(edge.callCount, maxCalls.value);
    const touches = lit.value?.edges.has(edge.id) ?? false;
    const dimmed = active.value !== null && !touches;
    const data: MapEdgeData = {
      label: edgeLabel(edge),
      stroke: tinted ? HEALTH_COLORS[health] : "var(--ui-text-dimmed)",
      labelColor: tinted ? HEALTH_COLORS[health] : undefined,
      width: weight.width,
      opacity: dimmed ? 0.1 : touches || hoveredEdge.value === edge.id ? 1 : weight.opacity,
      labelAt: exporting.value ? null : edgeLabelAnchor(edge, active.value, hoveredEdge.value),
    };
    return { id: edge.id, source: edge.source, target: edge.target, type: "map", data };
  }),
);

const flowId = "service-map";
const { fitView, zoomIn, zoomOut, viewport, getNodes } = useVueFlow(flowId);
const refit = () => fitView({ padding: 0.05, maxZoom: 1 });
watch(graph, () => nextTick(refit));
const zoomPercent = computed(() => `${Math.round(viewport.value.zoom * 100)}%`);

function focusOn(id: string) {
  // One URL change: two in a row would each start from the same old query.
  const isService = map.value?.nodes.find((node) => node.id === id)?.type === "service";
  setQuery({ node: id, ...(isService ? { focus: formatMapFocus([id]) } : {}) });
}

// Adds a service to the focus, or takes it out, keeping the others.
function toggleFocus(id: string) {
  setFocus(focus.value.includes(id) ? focus.value.filter((other) => other !== id) : [...focus.value, id]);
}

// ---------- legend ----------

const HEALTH_HINTS: Record<Health, string> = { healthy: "≤1% errors", degraded: "≤5% errors", error: ">5% errors" };
const healthLegend = (["healthy", "degraded", "error"] as const).map((health) => ({ health, label: HEALTH_LABELS[health], hint: HEALTH_HINTS[health] }));
// Only the node types on the map, services first.
const typeLegend = computed(() => {
  const present = new Set(graph.value.nodes.map((node) => node.type));
  return (Object.keys(NODE_TYPE_LABELS) as NodeType[]).filter((type) => present.has(type)).map((type) => ({ type, label: NODE_TYPE_LABELS[type], icon: MAP_NODE_ICONS[type] }));
});

// ---------- share: link, JSON, PNG ----------

const canvas = ref<HTMLElement | null>(null);

async function copyLink() {
  try {
    await navigator.clipboard.writeText(mapShareUrl(window.location.origin, route.path, { ...urlState.value, range: range.value }));
    toast.add({ title: "Link copied", description: "It opens this map with the same focus and time range." });
  } catch {
    toast.add({ title: "Loglane could not copy the link.", color: "error" });
  }
}

function exportJson() {
  if (!map.value) return;
  try {
    const payload = buildMapExport(map.value, graph.value, { focus: focus.value, hops: hops.value, range: range.value });
    downloadJson(payload, mapExportFilename("json"));
    toast.add({ title: "JSON downloaded", description: `${payload.nodes.length} nodes and ${payload.edges.length} edges.` });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not export the map.", error).message, color: "error" });
  }
}

// Renders the whole graph at 1:1 rather than the current viewport: the pane is redrawn at the nodes'
// bounds, on the page's own background, with no overlays.
async function downloadPng() {
  const pane = canvas.value?.querySelector<HTMLElement>(".vue-flow__transformationpane");
  const nodes = getNodes.value;
  if (!canvas.value || !pane || nodes.length === 0) return;
  exporting.value = true;
  try {
    await nextTick();
    const rect = getRectOfNodes(nodes);
    const pad = 32;
    const width = Math.ceil(rect.width + pad * 2);
    const height = Math.ceil(rect.height + pad * 2);
    const dataUrl = await toPng(pane, {
      backgroundColor: themeBackground(canvas.value),
      pixelRatio: 2,
      width,
      height,
      style: { width: `${width}px`, height: `${height}px`, transform: `translate(${pad - rect.x}px, ${pad - rect.y}px) scale(1)`, opacity: "1" },
      filter: (element) =>
        !(
          element instanceof HTMLElement &&
          (element.classList.contains("vue-flow__minimap") || element.classList.contains("vue-flow__controls") || "exportIgnore" in element.dataset)
        ),
    });
    downloadHref(dataUrl, mapExportFilename("png"));
    toast.add({ title: "PNG downloaded" });
  } catch {
    toast.add({ title: "Loglane could not render the map as an image.", color: "error" });
  } finally {
    exporting.value = false;
  }
}

const shareItems = computed(() => [
  [
    { label: "Copy link", icon: "i-lucide-link", onSelect: () => void copyLink() },
    { label: "Export JSON", icon: "i-lucide-file-json", disabled: !map.value, onSelect: exportJson },
    { label: "Download PNG", icon: "i-lucide-image-down", disabled: !map.value || graph.value.nodes.length === 0, onSelect: () => void downloadPng() },
  ],
]);
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <PageHeader title="Service map" description="Which services call which, and the databases, queues and hosts they reach.">
      <template #actions>
        <TimeframePicker :range="range" :max-days="settings?.maxQueryDays" @apply="applyRange" />
        <UTooltip text="Refresh">
          <Button variant="ghost" size="icon-sm" aria-label="Refresh" :disabled="loading" @click="load"><Icon :icon="RefreshIcon" /></Button>
        </UTooltip>
      </template>
    </PageHeader>
    <!-- Share lives in the top bar beside the breadcrumb, as on every page that can be shared. -->
    <div class="flex min-h-0 flex-1 flex-col">
      <ListHeader class="border-y border-(--ui-border)">
        <div class="flex flex-wrap items-center gap-2">
          <!-- Focus and the "?" sit at the start of the row, where the list toolbars keep their filter. -->
          <div class="-ml-2 flex items-center">
            <FilterMenu v-model:open="filterOpen" :properties="focusProperties" :filters="focusFilters" align="start" @update="onFocusFilter">
              <UTooltip text="Focus on services">
                <Button variant="ghost" size="icon-sm" aria-label="Focus on services" :class="focus.length ? 'text-primary outline-primary/25 hover:bg-primary/10 active:bg-primary/10' : 'text-(--ui-text-dimmed) hover:text-(--ui-text-muted)'">
                  <Icon :icon="ListFilterIcon" />
                </Button>
              </UTooltip>
            </FilterMenu>
            <!-- What the map is built from, behind a "?" rather than a line of text over the map. -->
            <UTooltip v-if="map" :content="{ side: 'bottom', align: 'start' }" :ui="{ content: 'h-auto max-w-80 py-1.5 whitespace-normal' }">
              <Button variant="ghost" size="icon-sm" aria-label="How the map is built" class="text-(--ui-text-dimmed) hover:text-(--ui-text-muted)"><Icon :icon="CircleHelpIcon" /></Button>
              <template #content>
                <p class="text-xs leading-relaxed">
                  <template v-if="map.sample.truncated">
                    Built from the latest <span class="font-mono tabular-nums">{{ map.sample.spans.toLocaleString("en-US") }}</span> spans, since
                    <Timestamp :date="map.sample.from" format="datetime" />.
                  </template>
                  <template v-else>Built from all <span class="font-mono tabular-nums">{{ map.sample.spans.toLocaleString("en-US") }}</span> spans in the range.</template>
                  Edges and external nodes come from that sample; service numbers cover the whole range.
                </p>
              </template>
            </UTooltip>
          </div>
          <USelect v-if="focus.length" v-model="hops" :items="hopItems" size="sm" class="w-28" aria-label="Hops around each focused service" />
          <!-- Share sits at the end of the map's own toolbar, not in the breadcrumb bar. -->
          <UDropdownMenu :items="shareItems" :content="{ align: 'end', side: 'bottom', sideOffset: 8 }">
            <Button variant="ghost" size="sm" class="-mr-2 ml-auto"><Icon :icon="Share08Icon" />Share</Button>
          </UDropdownMenu>
        </div>
        <FilterBar :properties="focusProperties" :filters="focusFilters" @update="onFocusFilter" @clear="setFocus([])" />
      </ListHeader>

      <div v-if="failed" class="flex items-center gap-2 border-b border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">
        <Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ failed }}
        <Button variant="secondary" size="sm" class="ml-auto" :loading="loading" @click="load">Try again</Button>
      </div>
      <USkeleton v-else-if="!map" class="min-h-[480px] w-full flex-1 rounded-none" />
      <div v-else-if="map.nodes.length === 0" class="flex flex-col items-center gap-3 border-b border-(--ui-border) px-6 py-16 text-center">
        <Icon :icon="NetworkIcon" class="size-8 text-(--ui-text-dimmed)" />
        <p class="text-sm font-medium text-(--ui-text-highlighted)">No spans in this range</p>
        <p class="max-w-sm text-sm text-(--ui-text-muted)">The map draws itself from OpenTelemetry traces. Send traces from two or more services, or try a longer range.</p>
      </div>
      <div v-else class="flex min-h-[480px] flex-1">
        <div ref="canvas" class="relative min-w-0 flex-1 overflow-hidden bg-(--ui-bg) transition-opacity" :class="{ 'opacity-60': loading }">
          <VueFlow
            :id="flowId"
            :nodes="flowNodes"
            :edges="flowEdges"
            :nodes-draggable="true"
            :nodes-connectable="false"
            :edges-updatable="false"
            :elements-selectable="false"
            :delete-key-code="null"
            :zoom-on-double-click="false"
            :min-zoom="0.2"
            :max-zoom="2"
            :fit-view-on-init="true"
            class="h-full w-full"
            @node-click="selectedId = selectedId === $event.node.id ? null : $event.node.id"
            @node-mouse-enter="hoveredNode = $event.node.id"
            @node-mouse-leave="hoveredNode = null"
            @edge-mouse-enter="hoveredEdge = $event.edge.id"
            @edge-mouse-leave="hoveredEdge = null"
            @pane-click="selectedId = null"
            @nodes-initialized="refit"
          >
            <template #node-service="{ data }">
              <ServiceMapNode :node="data" :selected="selectedId === data.id" :dimmed="lit !== null && !lit.nodes.has(data.id)" :color-by-health="colorByHealth" :nodes="map?.nodes ?? []" :edges="map?.edges ?? []" />
            </template>
            <template #edge-map="edgeProps">
              <ServiceMapEdge v-bind="edgeProps" />
            </template>
          </VueFlow>

          <div data-export-ignore class="pointer-events-none absolute bottom-3 left-3 z-10 sm:left-6 flex flex-col gap-1.5 rounded-md border border-(--ui-border) bg-(--ui-bg)/95 px-2.5 py-2 text-[11px] text-(--ui-text-muted)">
            <div v-if="colorByHealth" class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span v-for="item in healthLegend" :key="item.health" class="flex items-center gap-1.5">
                <span class="size-1.5 rounded-full" :style="{ backgroundColor: HEALTH_COLORS[item.health] }" />
                {{ item.label }}
                <span class="font-mono text-[10px] tabular-nums text-(--ui-text-dimmed)">{{ item.hint }}</span>
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span v-for="item in typeLegend" :key="item.type" class="flex items-center gap-1"><Icon :icon="item.icon" class="size-3" />{{ item.label }}</span>
              <span class="flex items-center gap-1.5 text-(--ui-text-dimmed)">
                <svg width="22" height="8" aria-hidden="true">
                  <line x1="0" y1="2" x2="22" y2="2" stroke="currentColor" stroke-width="1" />
                  <line x1="0" y1="6" x2="22" y2="6" stroke="currentColor" stroke-width="2.5" />
                </svg>
                Calls
              </span>
            </div>
          </div>

          <div data-export-ignore class="absolute right-3 bottom-3 z-10 flex items-center divide-x divide-(--ui-border) rounded-md border border-(--ui-border) bg-(--ui-bg)">
            <UTooltip text="Zoom out">
              <button type="button" class="flex size-7 items-center justify-center text-(--ui-text-muted) hover:text-(--ui-text-highlighted)" aria-label="Zoom out" @click="zoomOut()"><Icon :icon="ZoomOutIcon" class="size-3.5" /></button>
            </UTooltip>
            <span class="w-11 text-center font-mono text-[10px] tabular-nums text-(--ui-text-muted)">{{ zoomPercent }}</span>
            <UTooltip text="Zoom in">
              <button type="button" class="flex size-7 items-center justify-center text-(--ui-text-muted) hover:text-(--ui-text-highlighted)" aria-label="Zoom in" @click="zoomIn()"><Icon :icon="ZoomInIcon" class="size-3.5" /></button>
            </UTooltip>
            <UTooltip text="Fit to view">
              <button type="button" class="flex size-7 items-center justify-center text-(--ui-text-muted) hover:text-(--ui-text-highlighted)" aria-label="Fit to view" @click="refit"><Icon :icon="ExpandIcon" class="size-3.5" /></button>
            </UTooltip>
          </div>
        </div>
        <ServiceMapPanel
          v-if="selected"
          :node="selected"
          :nodes="map.nodes"
          :edges="map.edges"
          :range="range"
          :route-range="routeRange"
          :color-by-health="colorByHealth"
          :focus="focus"
          @close="selectedId = null"
          @focus="focusOn"
          @toggle-focus="toggleFocus"
          @select="(id: string) => (selectedId = id)"
        />
      </div>
    </div>
  </div>
</template>

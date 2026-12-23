<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import type { TableColumn } from "@nuxt/ui";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import TimeSeriesChart from "~/components/charts/TimeSeriesChart.vue";
import BreakdownRowSlideover from "~/components/services/BreakdownRowSlideover.vue";
import BreakdownTable from "~/components/services/BreakdownTable.vue";
import ResizableSlideover from "~/components/ResizableSlideover.vue";
import ServiceMapPanel from "~/components/service-map/ServiceMapPanel.vue";
import TimeframePicker from "~/components/telemetry/TimeframePicker.vue";
import NodeIcon from "~/components/service-map/NodeIcon.vue";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import ListEmptyState from "~/components/tables/ListEmptyState.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TablePagination from "~/components/tables/TablePagination.vue";
import TableToolbar from "~/components/tables/TableToolbar.vue";
import { useListEmpty } from "~/composables/useListEmpty";
import { useRecordList } from "~/composables/useRecordList";
import { useBreadcrumbLabel, useBreadcrumbMark } from "~/composables/useBreadcrumbs";
import { useServicesApi } from "~/composables/api/services";
import { useServiceCharts } from "~/composables/useServiceCharts";
import { useSettings } from "~/composables/useSettings";
import { getApiError } from "~/utils/api-types";
import { rangeToRouteQuery } from "~/utils/dashboards";
import {
  ActivityIcon,
  AlertCircleIcon,
  DatabaseIcon,
  ExternalLinkIcon,
  HeartPulseIcon,
  Layers01Icon,
  NetworkIcon,
  RefreshIcon,
  Timer02Icon,
  TriangleAlertIcon,
} from "~/utils/icons";
import { LIST_TABLE_UI, TABLE_GUTTER } from "~/utils/table-rows";
import { listSorting, sortHeader } from "~/utils/table-sort";
import {
  type Breakdown,
  BREAKDOWN_LABELS,
  type BreakdownResult,
  type BreakdownRow,
  BREAKDOWNS,
  exploreLink,
  formatMs,
  formatPercent,
  formatRate,
  HEALTH_COLORS,
  HEALTH_LABELS,
  healthOf,
  type MapEdge,
  NODE_TYPE_LABELS,
  type ServiceMap,
  type ServiceMetric,
  serviceQuery,
} from "~/utils/services-types";
import { DEFAULT_RANGE, encodeExplorerQuery } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });

const route = useRoute();
const router = useRouter();
const servicesApi = useServicesApi();
const { settings, load: loadSettings } = useSettings();

const name = computed(() => String(route.params.name));
useSeoMeta({ title: () => `${name.value} · Services · Loglane` });
useBreadcrumbLabel(() => name.value);

// The breakdowns (from this service's spans) and the services and resources it calls (from the service map).
const TABS = ["overview", ...BREAKDOWNS, "calls"] as const;
type Tab = (typeof TABS)[number];
const tab = computed<Tab>({
  get: () => ((TABS as readonly string[]).includes(String(route.query.tab)) ? (route.query.tab as Tab) : "overview"),
  set: (value) => void router.replace({ query: { ...route.query, tab: value === "overview" ? undefined : value } }),
});

// The range follows the user between pages; see usePageTimeRange.
const { range, applyRange } = usePageTimeRange({ fallback: DEFAULT_RANGE, maxDays: () => settings.value?.maxQueryDays });
// A span dragged on one of the page's charts becomes its range.
provideChartZoom((from, to) => applyRange({ kind: "absolute", from, to }));

// ---------- the service's numbers, and the breakdown of the open tab ----------

// The summary, its three charts (with their explorer queries) and the charts' markers; the service map's side
// panel draws the same charts from the same composable.
const { summary, error: summaryError, basis, charts: chartPanels, markers, load: loadSummary } = useServiceCharts(name, range);
const breakdowns = ref<Partial<Record<Breakdown, BreakdownResult>>>({});
const breakdownErrors = ref<Partial<Record<Breakdown, string>>>({});
const map = ref<ServiceMap | null>(null);
// Its language logo before its name in the breadcrumb, once the service map says which language it is.
useBreadcrumbMark(() => ({ type: "service", name: name.value, language: map.value?.nodes.find((node) => node.id === `service:${name.value}`)?.language }));
const mapError = ref<string | null>(null);
const loading = ref(false);
let runId = 0;

async function loadBreakdown(by: Breakdown, id: number) {
  try {
    const result = await servicesApi.breakdown(range.value, name.value, by);
    if (id === runId) breakdowns.value = { ...breakdowns.value, [by]: result };
  } catch (error) {
    if (id === runId) breakdownErrors.value = { ...breakdownErrors.value, [by]: getApiError("Loglane could not load this breakdown.", error).message };
  }
}

async function loadMap(id: number) {
  try {
    const result = await servicesApi.map(range.value);
    if (id === runId) map.value = result;
  } catch (error) {
    if (id === runId) mapError.value = getApiError("Loglane could not load the service map.", error).message;
  }
}

async function load() {
  const id = ++runId;
  loading.value = true;
  breakdowns.value = {};
  breakdownErrors.value = {};
  map.value = null;
  mapError.value = null;
  const tasks: Array<Promise<unknown>> = [loadSummary()];
  // The overview shows the top operations; the other tabs load their own breakdown when opened.
  // The map is always loaded: the header names the callers and callees, as the service map's panel does.
  if (tab.value !== "calls") tasks.push(loadBreakdown(tab.value === "overview" ? "operations" : tab.value, id));
  tasks.push(loadMap(id));
  await Promise.all(tasks);
  if (id === runId) loading.value = false;
}

onMounted(() => void loadSettings());
watch([range, name], load, { immediate: true, deep: true });
watch(tab, (value) => {
  if (value === "calls") {
    if (!map.value && !mapError.value) void loadMap(runId);
    return;
  }
  const by: Breakdown = value === "overview" ? "operations" : value;
  if (!breakdowns.value[by] && !breakdownErrors.value[by]) void loadBreakdown(by, runId);
});

// ---------- overview ----------

const href = (metric: ServiceMetric) => wp(exploreLink(serviceQuery(name.value, basis.value, metric, range.value), encodeExplorerQuery));
const topOperations = computed<BreakdownResult | null>(() => {
  const operations = breakdowns.value.operations;
  return operations ? { ...operations, rows: operations.rows.slice(0, 10) } : null;
});

const stats = computed(() => {
  const s = summary.value;
  if (!s) return [];
  return [
    { label: "RPS", icon: ActivityIcon, value: formatRate(s.perMinute), metric: "requests" as const },
    { label: "Error rate", icon: TriangleAlertIcon, value: formatPercent(s.errorRate), metric: "errors" as const },
    { label: "p50", icon: Timer02Icon, value: formatMs(s.p50), metric: "p50" as const },
    { label: "p90", icon: Timer02Icon, value: formatMs(s.p90), metric: "p90" as const },
    { label: "p99", icon: Timer02Icon, value: formatMs(s.p99), metric: "p99" as const },
  ];
});

// ---------- called services and resources, from the service map ----------

const downstream = computed(() => {
  if (!map.value) return [];
  const source = `service:${name.value}`;
  const byId = new Map(map.value.nodes.map((node) => [node.id, node]));
  return map.value.edges
    .filter((edge) => edge.source === source)
    .map((edge) => ({ edge, node: byId.get(edge.target) }))
    .filter((entry): entry is { edge: MapEdge; node: NonNullable<typeof entry.node> } => !!entry.node);
});

type Downstream = (typeof downstream.value)[number];
const downstreamType = (row: Downstream) => `${NODE_TYPE_LABELS[row.node.type]}${row.node.system ? ` · ${row.node.system}` : ""}`;
const DOWNSTREAM_LABELS: Record<string, string> = { name: "Called", type: "Type", calls: "Calls", errors: "Errors", avg: "Avg" };
const downstreamLabel = (id: string) => DOWNSTREAM_LABELS[id] ?? id;
// Searched, sorted and paged like the other tabs' tables, in memory so it does not write the page's URL.
const {
  query: downstreamQuery,
  sort: downstreamSort,
  customSort: downstreamCustomSort,
  setSort: setDownstreamSort,
  page: downstreamPage,
  perPage: downstreamPerPage,
  totalPages: downstreamTotalPages,
  rows: downstreamRows,
  allRows: downstreamAllRows,
  filteredRows: downstreamFiltered,
  loading: downstreamLoading,
} = useRecordList<Downstream, never>({
  rows: () => (map.value ? downstream.value : null),
  filterKeys: [],
  url: false,
  defaultSort: { key: "calls", direction: "desc" },
  getId: (row) => row.edge.id,
  searchFields: (row) => [row.node.name, downstreamType(row)],
  sortValue: (row, key) => {
    if (key === "name") return row.node.name;
    if (key === "type") return downstreamType(row);
    if (key === "calls") return row.edge.callCount;
    if (key === "errors") return row.edge.errorRate;
    if (key === "avg") return row.edge.avgDurationMs ?? undefined;
    return undefined;
  },
});
const downstreamSortOptions = Object.keys(DOWNSTREAM_LABELS).map((key) => ({ key, label: downstreamLabel(key) }));
const downstreamSorting = listSorting({ sort: downstreamSort, customSort: downstreamCustomSort, setSort: setDownstreamSort });
const downstreamVisibility = ref<Record<string, boolean>>({});
const downstreamFiltersOn = ref(false);
const downstreamEmpty = useListEmpty({
  allRows: downstreamAllRows,
  rows: downstreamRows,
  loading: downstreamLoading,
  query: downstreamQuery,
  filtersOn: downstreamFiltersOn,
  none: { title: "No calls in this range", description: `No calls from ${name.value} found in this range.` },
});
const downstreamTable = useTemplateRef("downstreamTable");
// The slideover steps through the called services in the order the table shows them, across pages.
const downstreamSteps = computed<Downstream["node"][]>(() => downstreamFiltered.value.map((entry) => entry.node));
const downstreamColumns: TableColumn<Downstream>[] = [
  {
    id: "name",
    header: sortHeader("Called"),
    accessorFn: (row) => row.node.name,
    enableHiding: false,
    cell: ({ row }) => {
      const { node } = row.original;
      return h("div", { class: "flex min-w-0 items-center gap-2" }, [
        h(NodeIcon, { type: node.type, name: node.name, system: node.system, language: node.language }),
        h(
          "button",
          {
            type: "button",
            class: "truncate text-left text-sm font-medium text-(--ui-text-highlighted) hover:underline",
            onClick: (event: MouseEvent) => {
              event.stopPropagation();
              openNode(node.id);
            },
          },
          [h(HighlightedText, { text: node.name, query: downstreamQuery.value })],
        ),
      ]);
    },
  },
  {
    id: "type",
    header: sortHeader("Type"),
    accessorFn: downstreamType,
    cell: ({ row }) => h("span", { class: "text-(--ui-text-muted)" }, [h(HighlightedText, { text: downstreamType(row.original), query: downstreamQuery.value })]),
  },
  {
    id: "calls",
    header: sortHeader("Calls", "right"),
    accessorFn: (row) => row.edge.callCount,
    cell: ({ row }) => h("div", { class: "text-right font-mono tabular-nums" }, row.original.edge.callCount.toLocaleString("en-US")),
  },
  {
    id: "errors",
    header: sortHeader("Errors", "right"),
    accessorFn: (row) => row.edge.errorRate,
    cell: ({ row }) => h("div", { class: "text-right font-mono tabular-nums" }, [h(Quantity, { text: formatPercent(row.original.edge.errorRate) })]),
  },
  {
    id: "avg",
    header: sortHeader("Avg", "right"),
    accessorFn: (row) => row.edge.avgDurationMs ?? undefined,
    sortUndefined: "last",
    cell: ({ row }) => h("div", { class: "text-right font-mono tabular-nums" }, [h(Quantity, { text: formatMs(row.original.edge.avgDurationMs) })]),
  },
];

const TAB_ICONS: Record<Tab, string> = { overview: ActivityIcon, endpoints: "i-lucide-route", operations: Layers01Icon, dependencies: DatabaseIcon, calls: NetworkIcon };

// A called service opens its page; a database, cache, queue or host opens its details from the service map
// in a slideover, stepping through the list.
const openNodeId = ref<string | null>(null);
const openNode = (id: string) => (openNodeId.value = id);
const nodeOpen = computed({
  get: () => openNodeId.value !== null,
  set: (open: boolean) => {
    if (!open) openNodeId.value = null;
  },
});
const openedNode = computed(() => (openNodeId.value ? (map.value?.nodes.find((node) => node.id === openNodeId.value) ?? null) : null));
function selectRow(_event: Event, row: { original: Downstream }) {
  openNode(row.original.node.id);
}

// A breakdown row (an endpoint, an operation, a dependency) opens its details in a slideover, stepping
// through the rows as the table shows them.
const openedRow = ref<{ breakdown: Breakdown; row: BreakdownRow | null; rows: BreakdownRow[] } | null>(null);
function openRow(breakdown: Breakdown, row: BreakdownRow, rows: BreakdownRow[]) {
  openedRow.value = { breakdown, row, rows };
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader :title="name" bordered>
      <template #actions>
        <TimeframePicker :range="range" :max-days="settings?.maxQueryDays" @apply="applyRange" />
        <UTooltip text="Refresh">
          <Button variant="ghost" size="icon-sm" aria-label="Refresh" :disabled="loading" @click="load"><Icon :icon="RefreshIcon" /></Button>
        </UTooltip>
        <Button variant="secondary" size="sm" @click="navigateTo(wp({ path: '/service-map', query: { ...rangeToRouteQuery(range), focus: `service:${name}`, node: `service:${name}` } }))">
          <Icon :icon="NetworkIcon" />Service map
        </Button>
      </template>
    </PageHeader>

    <div v-if="summaryError" class="flex items-center gap-2 border-b border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">
      <Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ summaryError }}
    </div>
    <PanelGrid v-else-if="summary === undefined" :cols="6">
      <div v-for="n in 6" :key="n" class="flex flex-col gap-2 px-3 py-3 sm:px-6"><USkeleton class="h-3 w-16" /><USkeleton class="h-6 w-20" /></div>
    </PanelGrid>
    <p v-else-if="summary === null" class="border-b border-(--ui-border) px-3 py-10 text-center text-sm text-(--ui-text-muted) sm:px-6">
      No spans from {{ name }} in this range. Try a longer range.
    </p>
    <PanelGrid v-else :cols="6">
      <div class="flex flex-col gap-1 px-3 py-3 sm:px-6">
        <MetaItem :icon="HeartPulseIcon" class="text-xs text-(--ui-text-muted)">Health</MetaItem>
        <span class="flex items-center gap-1.5 text-sm font-medium" :style="{ color: HEALTH_COLORS[healthOf(summary.errorRate)] }">
          <span class="size-2 rounded-full" :style="{ backgroundColor: HEALTH_COLORS[healthOf(summary.errorRate)] }" />{{ HEALTH_LABELS[healthOf(summary.errorRate)] }}
        </span>
      </div>
      <NuxtLink v-for="stat in stats" :key="stat.label" :to="href(stat.metric)" class="group flex flex-col gap-1 px-3 py-3 hover:bg-(--ui-bg-hover) sm:px-6">
        <span class="flex items-center gap-1 text-xs text-(--ui-text-muted)"><MetaItem :icon="stat.icon">{{ stat.label }}</MetaItem><Icon :icon="ExternalLinkIcon" class="size-3 opacity-0 group-hover:opacity-100" /></span>
        <Quantity class="font-mono text-lg font-semibold text-(--ui-text-highlighted)" :text="stat.value" />
      </NuxtLink>
    </PanelGrid>

    <div class="border-b border-(--ui-border) px-3 py-2 sm:px-6">
      <Tabs v-model="tab">
        <TabsList>
          <TabsTrigger value="overview"><Icon :icon="TAB_ICONS.overview" />Overview</TabsTrigger>
          <TabsTrigger v-for="by in BREAKDOWNS" :key="by" :value="by"><Icon :icon="TAB_ICONS[by]" />{{ BREAKDOWN_LABELS[by] }}</TabsTrigger>
          <TabsTrigger value="calls"><Icon :icon="TAB_ICONS.calls" />Called services</TabsTrigger>
        </TabsList>
      </Tabs>
    </div>

    <template v-if="tab === 'overview'">
      <PanelGrid v-if="summary" :cols="3">
        <div v-for="chart in chartPanels" :key="chart.key" class="min-w-0 px-3 py-4 sm:px-6">
          <TimeSeriesChart bare :title="chart.title" :tone="chart.key === 'errors' ? 'error' : undefined" :data="chart.data" :y-label="chart.yLabel" :height="180" :markers="markers" :share-query="chart.query" :share-title="`${chart.title} · ${name}`" />
        </div>
      </PanelGrid>
      <PanelGrid v-else-if="summary === undefined" :cols="3">
        <div v-for="n in 3" :key="n" class="px-3 py-4 sm:px-6"><USkeleton class="h-[220px] w-full" /></div>
      </PanelGrid>
      <PanelStack>
        <Panel title="Top operations" :icon="Layers01Icon" flush>
          <template #actions>
            <Button variant="ghost" size="sm" @click="tab = 'operations'">All operations</Button>
          </template>
          <BreakdownTable :service="name" breakdown="operations" :result="topOperations" :error="breakdownErrors.operations ?? null" :range="range" compact @open="(row, rows) => openRow('operations', row, rows)" />
        </Panel>
      </PanelStack>
    </template>

    <template v-else-if="tab === 'calls'">
      <div v-if="mapError" class="flex items-center gap-2 bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ mapError }}</div>
      <template v-else>
        <ListHeader>
          <TableToolbar
            v-model:query="downstreamQuery"
            search-label="Search called services"
            :sort-options="downstreamSortOptions"
            :sort="downstreamSort"
            :custom-sort="downstreamCustomSort"
            :columns="downstreamTable?.tableApi"
            :column-label="downstreamLabel"
            @sort="setDownstreamSort"
          >
            <template #start>
              <span class="pl-2.5 text-xs text-(--ui-text-muted)">
                <template v-if="map"><span class="font-mono tabular-nums">{{ downstreamFiltered.length }}</span> {{ downstreamFiltered.length === 1 ? "row" : "rows" }}</template>
              </span>
            </template>
          </TableToolbar>
        </ListHeader>
        <!-- A class, not v-show: UTable does not pass v-show to its root. -->
        <UTable
          ref="downstreamTable"
          :class="{ hidden: !!downstreamEmpty }"
          v-model:column-visibility="downstreamVisibility"
          v-model:sorting="downstreamSorting"
          :sorting-options="{ manualSorting: true }"
          :data="downstreamRows"
          :columns="downstreamColumns"
          :get-row-id="(row: Downstream) => row.edge.id"
          :loading="downstreamLoading"
          :ui="{ ...LIST_TABLE_UI, tr: LIST_TABLE_UI.tr.replace('data-[selectable=true]:cursor-default', 'data-[selectable=true]:cursor-pointer') }"
          @select="selectRow"
        >
          <template #empty>
            <div class="flex flex-col gap-3 py-2"><USkeleton v-for="n in 4" :key="n" class="h-5 w-full" /></div>
          </template>
        </UTable>
        <ListEmptyState
          v-if="downstreamEmpty"
          :empty="downstreamEmpty"
          :count="0"
          :query="downstreamQuery"
          one="row"
          many="rows"
          :icon="NetworkIcon"
          class="border-y border-(--ui-border)"
          @clear-search="downstreamQuery = ''"
        />
        <TablePagination
          v-if="!downstreamEmpty"
          v-model:page="downstreamPage"
          v-model:per-page="downstreamPerPage"
          :total-pages="downstreamTotalPages"
          :total="downstreamFiltered.length"
          one="row"
          many="rows"
          :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]"
        />
      </template>
      <p v-if="map?.sample.truncated" class="px-3 py-2 text-xs text-(--ui-text-dimmed) sm:px-6">
        From the service map, built from the latest <span class="font-mono tabular-nums">{{ map.sample.spans.toLocaleString("en-US") }}</span> spans of the range.
      </p>
    </template>

    <template v-else>
      <BreakdownTable :key="tab" :service="name" :breakdown="tab" :result="breakdowns[tab] ?? null" :error="breakdownErrors[tab] ?? null" :range="range" @open="(row, rows) => openRow(tab as Breakdown, row, rows)" />
    </template>

    <BreakdownRowSlideover
      v-if="openedRow"
      v-model:row="openedRow.row"
      :service="name"
      :breakdown="openedRow.breakdown"
      :group-keys="breakdowns[openedRow.breakdown]?.groupKeys ?? []"
      :rows="openedRow.rows"
      :range="range"
      :markers="markers"
    />

    <ResizableSlideover v-model:open="nodeOpen" storage-key="service-node" :default-width="480" bare :title="openedNode?.name ?? 'Details'">
      <ServiceMapPanel
        v-if="openedNode && map"
        :node="openedNode"
        :nodes="map.nodes"
        :steps="downstreamSteps"
        :edges="map.edges"
        :range="range"
        :route-range="rangeToRouteQuery(range)"
        :color-by-health="true"
        :focus="[]"
        embedded
        @close="nodeOpen = false"
        @select="openNode"
      />
    </ResizableSlideover>
  </div>
</template>

<script setup lang="ts">
import ServiceCard from "~/components/services/ServiceCard.vue";
import FilterBar from "~/components/tables/FilterBar.vue";
import HiddenByFilters from "~/components/tables/HiddenByFilters.vue";
import ListEmptyState from "~/components/tables/ListEmptyState.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TablePagination from "~/components/tables/TablePagination.vue";
import TableToolbar from "~/components/tables/TableToolbar.vue";
import TimeframePicker from "~/components/telemetry/TimeframePicker.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useServicesApi } from "~/composables/api/services";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import { useSettings } from "~/composables/useSettings";
import { getApiError } from "~/utils/api-types";
import { rangeToRouteQuery } from "~/utils/dashboards";
import { AlertCircleIcon, ChartLineIcon, HeartPulseIcon, NetworkIcon, ServerIcon } from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter } from "~/utils/list-filters";
import {
  exploreLink,
  HEALTH_COLORS,
  HEALTH_LABELS,
  type Health,
  healthOf,
  type ServiceMetric,
  serviceQuery,
  type ServicesResult,
  type ServiceSummary,
} from "~/utils/services-types";
import { rowLinkOptions, TABLE_GUTTER } from "~/utils/table-rows";
import { DEFAULT_RANGE, encodeExplorerQuery } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Services · Loglane" });

const route = useRoute();
const servicesApi = useServicesApi();
const { settings, load: loadSettings } = useSettings();

// The range follows the user between pages; see usePageTimeRange.
const { range, applyRange } = usePageTimeRange({ fallback: DEFAULT_RANGE, maxDays: () => settings.value?.maxQueryDays });
const result = ref<ServicesResult | null>(null);
const failed = ref<string | null>(null);
const reloading = ref(false);
let runId = 0;
const languages = ref(new Map<string, string>());

async function load() {
  const id = ++runId;
  reloading.value = true;
  try {
    // The service map (cached for a minute) names each service's SDK language, for its logo; the list
    // shows without it when the map fails or is slow.
    void servicesApi
      .map(range.value)
      .then((map) => {
        if (id === runId) languages.value = new Map(map.nodes.filter((node) => node.type === "service" && node.language).map((node) => [node.name, node.language as string]));
      })
      .catch(() => {});
    const next = await servicesApi.list(range.value);
    if (id !== runId) return;
    result.value = next;
    failed.value = null;
  } catch (error) {
    if (id === runId) failed.value = getApiError("Loglane could not load the services.", error).message;
  } finally {
    if (id === runId) reloading.value = false;
  }
}
onMounted(() => {
  void loadSettings();
});
watch(range, load, { immediate: true, deep: true });

const FILTER_KEYS = ["health", "basis"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const healthOfService = (service: ServiceSummary): Health => healthOf(service.errorRate);
const matches = (service: ServiceSummary, { health, basis }: ListFilters<FilterKey>) =>
  (!health || matchesListFilter(healthOfService(service), health)) && (!basis || matchesListFilter(service.basis, basis));

// A null range result is still loading; the list keeps the last rows while a new range loads.
const services = computed(() => result.value?.services ?? null);
const {
  query: search,
  filters,
  setFilter,
  setFilters,
  sort,
  customSort,
  setSort,
  page,
  perPage,
  totalPages,
  rows,
  allRows,
  searchedRows,
  filteredRows,
  loading,
} = useRecordList<ServiceSummary, FilterKey>({
  rows: services,
  filterKeys: FILTER_KEYS,
  matches,
  getId: (service) => service.service,
  defaultSort: { key: "throughput", direction: "desc" },
  searchFields: (service) => [service.service],
  sortValue: (service, key) => {
    if (key === "name") return service.service;
    if (key === "errorRate") return service.errorRate;
    if (key === "latency") return service.p90;
    if (key === "lastSeen") return service.lastSeenAt;
    return service.perMinute;
  },
});

const HEALTH_HINTS: Record<Health, string> = { healthy: "1% errors or fewer", degraded: "Up to 5% errors", error: "More than 5% errors" };
const filterProperties = computed<ListFilterProperty[]>(() => [
  {
    key: "health",
    label: "Health",
    icon: HeartPulseIcon,
    plural: "states",
    options: (["healthy", "degraded", "error"] as const).map((health) => ({
      value: health,
      label: HEALTH_LABELS[health],
      color: HEALTH_COLORS[health],
      description: HEALTH_HINTS[health],
    })),
  },
  {
    key: "basis",
    label: "Measured on",
    icon: ServerIcon,
    plural: "bases",
    options: [
      { value: "entry", label: "Entry spans", description: "Server and consumer spans, or root spans" },
      { value: "all", label: "All spans", description: "No entry spans in this range" },
    ],
  },
]);
const { filtersOn, counts: filterCounts, hiddenCount } = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches });

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: {
    title: "No services in this range",
    description: "Services appear when they send OpenTelemetry spans with a service.name. Try a longer range, or send traces to the OTLP endpoint.",
  },
});

const detailHref = (service: ServiceSummary) => wp({ path: `/services/${encodeURIComponent(service.service)}`, query: rangeToRouteQuery(range.value) });
const href = (service: ServiceSummary, metric: ServiceMetric) => wp(exploreLink(serviceQuery(service.service, service.basis, metric, range.value), encodeExplorerQuery));
function openCard(event: Event, service: ServiceSummary) {
  void navigateTo(detailHref(service), rowLinkOptions(event));
}

const rowItems = (service: ServiceSummary) => [
  [
    { label: "Open service", icon: ServerIcon, onSelect: () => void navigateTo(detailHref(service)) },
    { label: "Open in Explorer", icon: ChartLineIcon, onSelect: () => void navigateTo(href(service, "requests")) },
    {
      label: "Show on the service map",
      icon: NetworkIcon,
      onSelect: () =>
        void navigateTo(wp({ path: "/service-map", query: { ...rangeToRouteQuery(range.value), focus: `service:${service.service}`, node: `service:${service.service}` } })),
    },
  ],
];

const SORT_LABELS: Record<string, string> = { name: "Service", throughput: "RPS", errorRate: "Error rate", latency: "Latency (p90)", lastSeen: "Last seen" };
const SORT_OPTIONS = Object.entries(SORT_LABELS).map(([key, label]) => ({ key, label }));
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Services" description="RPS, errors and latency of every service, measured where requests enter it.">
      <template #actions>
        <TimeframePicker :range="range" :max-days="settings?.maxQueryDays" @apply="applyRange" />
      </template>
    </PageHeader>

    <div v-if="failed && !result" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search services"
          :filters-active="filtersOn"
          :filter-properties="filterProperties"
          :filter-values="filters"
          :filter-counts="filterCounts"
          :sort-options="SORT_OPTIONS"
          :sort="sort"
          :custom-sort="customSort"
          reload
          :reloading="reloading"
          @filter="setFilter"
          @sort="setSort"
          @refresh="load"
        >
          <template #start>
            <span class="pl-2.5 text-xs text-(--ui-text-muted)">
              <template v-if="result"><span class="font-mono tabular-nums">{{ filteredRows.length }}</span> {{ filteredRows.length === 1 ? "service" : "services" }}</template>
            </span>
          </template>
        </TableToolbar>
        <FilterBar :properties="filterProperties" :filters="filters" :counts="filterCounts" @update="setFilter" @clear="setFilters({})" />
      </ListHeader>

      <p v-if="failed" class="border-t border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">The refresh did not load. {{ failed }}</p>

      <div v-if="!empty" class="grid grid-cols-1 gap-4 border-t border-(--ui-border) px-3 py-4 sm:px-6 md:grid-cols-2 xl:grid-cols-3" :class="reloading && !!result && 'opacity-60 transition-opacity'">
        <template v-if="loading && !rows.length">
          <USkeleton v-for="n in 6" :key="n" class="h-32 rounded-lg" />
        </template>
        <ServiceCard
          v-for="service in rows"
          :key="service.service"
          :service="service"
          :to="detailHref(service)"
          :metric-href="(metric) => href(service, metric)"
          :language="languages.get(service.service)"
          :query="search"
          :items="rowItems(service)"
          @open="openCard($event, service)"
        />
      </div>

      <ListEmptyState
        v-if="empty"
        :empty="empty"
        :count="hiddenCount"
        :query="search"
        one="service"
        many="services"
        :icon="ServerIcon"
        class="border-y border-(--ui-border)"
        @clear="setFilters({})"
        @clear-search="search = ''"
      />
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="service" many="services" @clear="setFilters({})" />
      <TablePagination
        v-if="!empty"
        v-model:page="page"
        v-model:per-page="perPage"
        :total-pages="totalPages"
        :total="filteredRows.length"
        one="service"
        many="services"
        :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]"
      />
    </template>
  </div>
</template>

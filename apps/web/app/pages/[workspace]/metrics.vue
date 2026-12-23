<script setup lang="ts">
import FilterBar from "~/components/tables/FilterBar.vue";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import TableToolbar from "~/components/tables/TableToolbar.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import TimeSeriesChart from "~/components/charts/TimeSeriesChart.vue";
import AggregateTable from "~/components/telemetry/results/AggregateTable.vue";
import AddToDashboardModal from "~/components/library/AddToDashboardModal.vue";
import MetricFilters from "~/components/metrics/MetricFilters.vue";
import KeyTypeMark from "~/components/telemetry/builder/KeyTypeMark.vue";
import OptionMenu from "~/components/telemetry/builder/OptionMenu.vue";
import TimeframePicker from "~/components/telemetry/TimeframePicker.vue";
import { useServicesApi } from "~/composables/api/services";
import { useApi } from "~/composables/useApi";
import { useBreadcrumbs } from "~/composables/useBreadcrumbs";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import { useMarkers } from "~/composables/useMarkers";
import { useSettings } from "~/composables/useSettings";
import { provideSeriesHighlight } from "~/composables/useSeriesHighlight";
import { getApiError } from "~/utils/api-types";
import { rangeToRouteQuery } from "~/utils/dashboards";
import { ActivityIcon, AlertCircleIcon, ChartLineIcon, ChevronDownIcon, GaugeIcon, GroupIcon, LayoutDashboardIcon, ServerIcon, SigmaIcon, TagIcon } from "~/utils/icons";
import MetricTypeIcon from "~/components/metrics/MetricTypeIcon.vue";
import { type ListFilterProperty, type ListFilters, matchesListFilter, valuesInRows } from "~/utils/list-filters";
import { METRIC_TYPE_KEY_LABELS, metricTypeBadge, metricTypeKey } from "~/utils/metrics-list";
import {
  aggregationsFor,
  defaultAggregation,
  defaultField,
  ENGINE_AGGREGATIONS,
  type EngineAggregation,
  exploreLink,
  type MetricAggregation,
  metricExplorerQuery,
  metricFilter,
  type MetricInfo,
  METRIC_TYPE_LABELS,
  PERCENTILES,
} from "~/utils/services-types";
import { buildQueryRequest, defaultExplorerQuery, encodeExplorerQuery, type Filter, requestFilters, resolveTimeframe, DEFAULT_RANGE } from "~/utils/telemetry/query";
import { calculationsAsGroups, type TelemetryCalculation, toChartCalculations } from "~/utils/telemetry/results";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Metrics · Loglane" });

const route = useRoute();
const router = useRouter();
const api = useApi();
// One group lit up across the chart and the table under it.
provideSeriesHighlight();
const servicesApi = useServicesApi();
const { settings, load: loadSettings } = useSettings();

// The range follows the user between pages; see usePageTimeRange.
const { range, applyRange } = usePageTimeRange({ fallback: DEFAULT_RANGE, maxDays: () => settings.value?.maxQueryDays });
// A span dragged on one of the page's charts becomes its range.
provideChartZoom((from, to) => applyRange({ kind: "absolute", from, to }));

const { markers } = useMarkers(() => resolveTimeframe(range.value, Date.now()));

// ---------- the list of metrics ----------

const metrics = ref<MetricInfo[] | null>(null);
const listError = ref<string | null>(null);
const loadingList = ref(false);

async function loadList() {
  loadingList.value = true;
  try {
    metrics.value = await servicesApi.metrics(range.value);
    listError.value = null;
  } catch (error) {
    listError.value = getApiError("Loglane could not list the metrics.", error).message;
  } finally {
    loadingList.value = false;
  }
}
onMounted(() => void loadSettings());
watch(range, loadList, { immediate: true, deep: true });

const selectedName = computed({
  get: () => (typeof route.query.metric === "string" ? route.query.metric : null),
  set: (value: string | null) => void router.replace({ query: { ...route.query, metric: value ?? undefined } }),
});
const selected = computed(() => metrics.value?.find((metric) => metric.name === selectedName.value) ?? null);

// The list is one list in two shapes: a full table while no metric is open, a narrow rail beside the chart once
// one is. Both read the same search, filters and sort, so picking a metric keeps the list as it was.
const FILTER_KEYS = ["type", "service"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const matchesMetric = (metric: MetricInfo, { type, service }: ListFilters<FilterKey>) =>
  (!type || matchesListFilter(metricTypeKey(metric), type)) && (!service || matchesListFilter(metric.services, service));
const {
  query: search,
  filters: listFilters,
  setFilter,
  setFilters,
  sort,
  customSort,
  setSort,
  allRows,
  searchedRows,
  filteredRows,
} = useRecordList<MetricInfo, FilterKey>({
  rows: metrics,
  filterKeys: FILTER_KEYS,
  matches: matchesMetric,
  getId: (metric) => metric.name,
  defaultSort: { key: "name", direction: "asc" },
  searchFields: (metric) => [metric.name, ...metric.services],
  sortValue: (metric, key) => (key === "type" ? metricTypeBadge(metric) : metric.name),
});

// The page opens on a metric: with none in the URL (or one no longer in the range), the first in the list.
watch(
  [filteredRows, selectedName, metrics],
  () => {
    if (!metrics.value || selected.value) return;
    const first = filteredRows.value[0];
    if (first && (!selectedName.value || !metrics.value.some((metric) => metric.name === selectedName.value))) selectedName.value = first.name;
  },
  { immediate: true },
);

const filterProperties = computed<ListFilterProperty[]>(() => [
  {
    key: "type",
    label: "Type",
    icon: TagIcon,
    plural: "types",
    options: valuesInRows(allRows.value, metricTypeKey, listFilters.value.type).map((value) => ({ value, label: METRIC_TYPE_KEY_LABELS[value] ?? value })),
  },
  {
    key: "service",
    label: "Service",
    icon: ServerIcon,
    plural: "services",
    options: valuesInRows(allRows.value, (metric) => metric.services, listFilters.value.service).map((value) => ({ value, label: value })),
  },
]);
const { filtersOn, counts: filterCounts } = useListFilters({ properties: filterProperties, filters: listFilters, rows: searchedRows, matches: matchesMetric });
const SORT_OPTIONS = [
  { key: "name", label: "Name" },
  { key: "type", label: "Type" },
];
function clearListFilters() {
  search.value = "";
  setFilters({});
}

// Metrics › <metric> while one is open; the section crumb goes back to the table, keeping the range.
const listPath = computed(() => {
  const params = new URLSearchParams(rangeToRouteQuery(range.value));
  const text = params.toString();
  return text ? `/metrics?${text}` : "/metrics";
});
useBreadcrumbs(() =>
  selectedName.value ? [{ label: "Metrics", icon: ActivityIcon, to: listPath.value }, { label: selectedName.value }] : [{ label: "Metrics", icon: ActivityIcon }],
);

// ---------- the chart's settings ----------

const aggregation = ref<MetricAggregation>("avg");
const field = ref("value");
// The select cannot hold an empty value (Reka keeps "" for "no selection"), so no grouping has its own.
const NO_GROUP = "__none__";
const groupBy = ref<string>(NO_GROUP);
const filters = ref<Filter[]>([]);
const keys = ref<Array<{ key: string; type: Filter["type"] }>>([]);

// Fields the receiver writes for the point itself, not attributes to group or filter by.
const POINT_FIELDS =
  /^(value|count|sum|min|max|scale|zeroCount|startTime|aggregationTemporality|isMonotonic|name|unit|description|quantiles\..+|bucketCounts\.\d+|explicitBounds\.\d+)$/;
const VALUE_FIELDS = /^(value|count|sum|min|max|quantiles\..+)$/;

watch(
  selected,
  async (metric, previous) => {
    if (!metric || metric.name === previous?.name) return;
    aggregation.value = defaultAggregation(metric);
    field.value = defaultField(metric.type);
    groupBy.value = NO_GROUP;
    filters.value = [];
    keys.value = [];
    try {
      const items = await api.telemetry.keys({
        timeframe: resolveTimeframe(range.value, Date.now()),
        filters: [{ key: "$metadata.metricName", type: "string", operation: "eq", value: metric.name }],
        limit: 300,
      });
      if (selected.value?.name === metric.name) keys.value = items.map((item) => ({ key: item.key, type: item.type }));
    } catch {
      keys.value = [];
    }
  },
  { immediate: true },
);

const attributeKeys = computed(() => keys.value.filter((key) => !POINT_FIELDS.test(key.key) && !key.key.startsWith("$metadata.") && key.key !== "dataset"));
// The pickers' trigger: a quiet bordered button holding an icon, the choice and a chevron.
const PICKER =
  "inline-flex h-7 max-w-64 items-center gap-1.5 rounded-md border border-(--ui-border) px-2 text-xs text-(--ui-text-highlighted) hover:border-(--ui-border-accented) hover:bg-(--ui-bg-hover) data-[state=open]:border-(--ui-border-accented) focus-visible:outline-none";
const groupOptions = computed(() => [
  { label: "None", value: NO_GROUP, description: "One line for all the metric's points." },
  { label: "Service", value: "$metadata.service", description: "A line per service that sends the metric." },
  ...attributeKeys.value.map((key) => ({ label: key.key, value: key.key, description: `A line per value of the ${key.key} attribute.` })),
]);
const groupLabelOf = (value: string) => groupOptions.value.find((option) => option.value === value)?.label ?? value;
// What each of a point's numbers is: a gauge or sum has a value; a histogram or summary its count, sum, min and max.
const FIELD_DESCRIPTIONS: Record<string, string> = {
  value: "The number the point recorded.",
  count: "How many measurements the point summarises.",
  sum: "The total of the measurements the point summarises.",
  min: "The smallest measurement the point summarises.",
  max: "The largest measurement the point summarises.",
};
const fieldOptions = computed(() => {
  const numeric = keys.value.filter((key) => key.type === "number" && VALUE_FIELDS.test(key.key)).map((key) => key.key);
  const all = [...new Set([field.value, ...numeric])].filter(Boolean);
  return all.map((value) => ({
    label: value,
    value,
    description: FIELD_DESCRIPTIONS[value] ?? (value.startsWith("quantiles.") ? `The summary's ${value.slice(10)} quantile.` : "A number on the point."),
  }));
});

const AGGREGATION_LABELS: Record<MetricAggregation, string> = {
  avg: "Average",
  sum: "Sum",
  min: "Min",
  max: "Max",
  count: "Count of points",
  rate: "Rate per second",
  increase: "Increase",
  percentiles: "Percentiles (from buckets)",
};
// The y-axis title: short, because the chart's height is all it has.
const AXIS_LABELS: Record<MetricAggregation, string> = {
  avg: "Average",
  sum: "Sum",
  min: "Min",
  max: "Max",
  count: "Points",
  rate: "Per second",
  increase: "Increase",
  percentiles: "Percentile",
};
// What each calculation does, shown beside the list as the pointer moves over it.
const AGGREGATION_DESCRIPTIONS: Record<MetricAggregation, string> = {
  avg: "The mean of the points in each time bucket.",
  sum: "The points added up in each time bucket.",
  min: "The lowest point in each time bucket.",
  max: "The highest point in each time bucket.",
  count: "How many points arrived in each time bucket, whatever their value.",
  rate: "How fast a counter grows, per second.",
  increase: "How much a counter grew in each time bucket.",
  percentiles: "p50, p90 and p99, read from the histogram's buckets.",
};
const aggregationOptions = computed(() =>
  (selected.value ? aggregationsFor(selected.value) : [...ENGINE_AGGREGATIONS]).map((value) => ({
    label: AGGREGATION_LABELS[value],
    value,
    description: AGGREGATION_DESCRIPTIONS[value],
  })),
);
const isEngine = computed(() => (ENGINE_AGGREGATIONS as readonly string[]).includes(aggregation.value));

const groupByValue = computed(() => {
  if (groupBy.value === NO_GROUP) return undefined;
  const type = groupBy.value === "$metadata.service" ? "string" : (keys.value.find((key) => key.key === groupBy.value)?.type ?? "string");
  return { type, value: groupBy.value } as const;
});

// The query behind an engine chart: also what Explorer opens and what a dashboard widget keeps.
const explorerQuery = computed(() =>
  selected.value
    ? metricExplorerQuery(selected.value.name, field.value, aggregation.value as EngineAggregation, range.value, { groupBy: groupByValue.value, filters: filters.value })
    : null,
);
// Rate, increase and percentiles are worked out by the API; Explorer can show the points they come from.
const pointsQuery = computed(() =>
  selected.value ? { ...defaultExplorerQuery(), view: "events" as const, range: range.value, filters: [metricFilter(selected.value.name), ...filters.value] } : null,
);
const exploreHref = computed(() => {
  const query = isEngine.value ? explorerQuery.value : pointsQuery.value;
  return query ? wp(exploreLink(query, encodeExplorerQuery)) : null;
});

// ---------- running the chart ----------

const calculations = ref<TelemetryCalculation[] | null>(null);
const chartError = ref<string | null>(null);
const chartNote = ref<string | null>(null);
const loadingChart = ref(false);
let runId = 0;

async function runChart() {
  const metric = selected.value;
  if (!metric) return;
  const id = ++runId;
  loadingChart.value = true;
  chartError.value = null;
  chartNote.value = null;
  const now = Date.now();
  try {
    if (isEngine.value && explorerQuery.value) {
      const result = await api.telemetry.query(buildQueryRequest(explorerQuery.value, { now }));
      if (id === runId) calculations.value = result.calculations ?? [];
    } else {
      const percentiles = aggregation.value === "percentiles";
      const result = await servicesApi.metricSeries(
        {
          metric: metric.name,
          mode: percentiles ? "percentile" : (aggregation.value as "rate" | "increase"),
          field: percentiles ? undefined : field.value,
          quantiles: percentiles ? [...PERCENTILES] : undefined,
          groupBy: groupByValue.value,
          filters: requestFilters(filters.value),
        },
        range.value,
        now,
      );
      if (id !== runId) return;
      calculations.value = result.calculations;
      const notes: string[] = [];
      if (result.truncated) notes.push(`Worked out from the latest ${result.points.toLocaleString("en-US")} points of the range, so the chart may start late.`);
      if (result.skipped) notes.push(`${result.skipped.toLocaleString("en-US")} points had other bucket bounds and were left out.`);
      chartNote.value = notes.join(" ") || null;
    }
  } catch (error) {
    if (id === runId) chartError.value = getApiError("The chart's query failed.", error).message;
  } finally {
    if (id === runId) loadingChart.value = false;
  }
}
watch([selected, aggregation, field, groupBy, filters, range], runChart, { deep: true });

const charts = computed(() => {
  const list = toChartCalculations(calculations.value ?? []);
  return aggregation.value === "percentiles" ? calculationsAsGroups(list, (alias) => /^p\d+/.exec(alias)?.[0] ?? alias) : list;
});
const empty = computed(() => !!calculations.value && !calculations.value.some((calculation) => calculation.aggregates.length > 0));
const addOpen = ref(false);
const chartTitle = computed(() => (selected.value ? `${AGGREGATION_LABELS[aggregation.value]} of ${selected.value.name}` : ""));

const TYPE_NOTES: Partial<Record<MetricInfo["type"], string>> = {
  exponential_histogram: "Exponential histogram buckets are not stored, so there are no percentiles for this metric. Count, sum, min and max are.",
  summary: "Summaries carry the quantiles the SDK computed (quantiles.pNN). Averaging them over time is an approximation.",
};
</script>


<template>
  <div class="flex min-h-0 flex-1 flex-col" :class="!selectedName && 'overflow-y-auto'">
    <PageHeader title="Metrics" description="OpenTelemetry metrics." bordered>
      <template #actions>
        <TimeframePicker :range="range" :max-days="settings?.maxQueryDays" @apply="applyRange" />
      </template>
    </PageHeader>

    <div v-if="listError && !metrics" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ listError }}</p>
      <Button variant="secondary" size="sm" :loading="loadingList" @click="loadList">Try again</Button>
    </div>

    <!-- The list as a rail beside the chart of the open metric; the page opens on the first metric. -->
    <div v-else class="flex min-h-0 flex-1">
      <aside class="flex w-80 shrink-0 flex-col border-r border-(--ui-border)" aria-label="Metrics">
        <div class="flex flex-col gap-2 border-b border-(--ui-border) py-2 pr-1.5 pl-3">
          <TableToolbar
            v-model:query="search"
            search-label="Search metrics"
            :filters-active="filtersOn"
            :filter-properties="filterProperties"
            :filter-values="listFilters"
            :filter-counts="filterCounts"
            :sort-options="SORT_OPTIONS"
            :sort="sort"
            :custom-sort="customSort"
            reload
            :reloading="loadingList"
            @filter="setFilter"
            @sort="setSort"
            @refresh="loadList"
          >
          </TableToolbar>
          <FilterBar :properties="filterProperties" :filters="listFilters" :counts="filterCounts" @update="setFilter" @clear="setFilters({})" />
        </div>
        <div v-if="!metrics" class="flex flex-col divide-y divide-(--ui-border)">
          <div v-for="n in 10" :key="n" class="flex flex-col gap-1.5 px-3 py-2.5"><USkeleton class="h-3.5 w-48" /><USkeleton class="h-3 w-32" /></div>
        </div>
        <p v-else-if="filteredRows.length === 0" class="px-3 py-8 text-center text-sm text-(--ui-text-muted)">
          {{ metrics.length === 0 ? "No metrics in this range." : "No metric matches." }}
          <button v-if="search || filtersOn" type="button" class="text-(--ui-text-highlighted) underline-offset-2 hover:underline" @click="clearListFilters">Clear</button>
        </p>
        <ul v-else class="min-h-0 flex-1 divide-y divide-(--ui-border) overflow-y-auto">
          <li v-for="metric in filteredRows" :key="metric.name">
            <button
              type="button"
              class="relative flex w-full flex-col gap-1 px-3 py-2 text-left hover:bg-(--ui-bg-hover)"
              :class="metric.name === selectedName && 'bg-(--ui-bg-hover) before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-(--ui-primary)'"
              :aria-current="metric.name === selectedName ? 'true' : undefined"
              @click="selectedName = metric.name"
            >
              <span class="flex min-w-0 items-center gap-2">
                <MetricTypeIcon :metric="metric" />
                <span class="min-w-0 flex-1 truncate font-mono text-xs text-(--ui-text-highlighted)" :title="metric.name"><HighlightedText :text="metric.name" :query="search" /></span>
              </span>
              <span class="flex min-w-0 items-center gap-2 pl-5.5 text-[11px] text-(--ui-text-dimmed)">
                <span class="min-w-0 flex-1 truncate" :title="metric.services.join(', ')">{{ metric.services.join(", ") || "No service" }}</span>
              </span>
            </button>
          </li>
        </ul>
      </aside>

      <section class="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div v-if="!selected && !metrics" class="flex flex-col gap-3 px-3 py-4 sm:px-6"><USkeleton class="h-5 w-72" /><USkeleton class="h-72 w-full" /></div>
        <div v-else-if="!selected" class="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
          <Icon :icon="GaugeIcon" class="size-8 text-(--ui-text-dimmed)" />
          <p class="text-sm font-medium text-(--ui-text-highlighted)">No metric {{ selectedName }} in this range</p>
          <p class="max-w-sm text-sm text-(--ui-text-muted)">Pick another metric on the left, or try a longer range.</p>
        </div>
        <template v-else>
          <div class="flex flex-wrap items-start justify-between gap-3 border-b border-(--ui-border) py-3 pr-1.5 pl-3 sm:pr-4.5 sm:pl-6">
            <div class="min-w-0">
              <h2 class="truncate font-mono text-sm font-medium text-(--ui-text-highlighted)" :title="selected.name">{{ selected.name }}</h2>
              <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--ui-text-muted)">
                <MetaItem :icon="TagIcon">{{ METRIC_TYPE_LABELS[selected.type] }}<template v-if="selected.monotonic"> · monotonic</template></MetaItem>
                <MetaItem v-if="selected.unit" :icon="ActivityIcon" mono>{{ selected.unit }}</MetaItem>
                <MetaItem v-if="selected.temporality" :icon="ChartLineIcon">{{ selected.temporality }}</MetaItem>
                <MetaItem v-if="selected.services.length" :icon="ServerIcon"><span class="truncate">{{ selected.services.join(", ") }}</span></MetaItem>
              </div>
            </div>
            <div class="flex items-center gap-1.5">
              <Button v-if="exploreHref" variant="secondary" size="sm" @click="navigateTo(exploreHref)"><Icon :icon="ChartLineIcon" />{{ isEngine ? "Open in Explorer" : "Open points in Explorer" }}</Button>
              <UTooltip :text="isEngine ? 'Add this chart to a dashboard' : 'Rate, increase and percentiles are worked out outside the query engine, so they cannot go on a dashboard yet'">
                <Button variant="secondary" size="sm" :disabled="!isEngine" @click="addOpen = true"><Icon :icon="LayoutDashboardIcon" />Add to dashboard</Button>
              </UTooltip>
            </div>
          </div>

          <div class="flex flex-col gap-2 border-b border-(--ui-border) px-3 py-3 sm:px-6">
            <!-- One sentence, read left to right: what to calculate, of which field, a line per what. Each picker
                 explains the option under the pointer, as the query builder's do. -->
            <div class="flex flex-wrap items-center gap-x-2 gap-y-2 text-xs">
              <OptionMenu v-model="aggregation" :options="aggregationOptions" heading="Calculate">
                <button type="button" :class="PICKER" aria-label="Calculation">
                  <Icon :icon="SigmaIcon" class="size-3.5 text-(--ui-text-muted)" />{{ AGGREGATION_LABELS[aggregation] }}<Icon :icon="ChevronDownIcon" class="size-3.5 text-(--ui-text-dimmed)" />
                </button>
              </OptionMenu>
              <template v-if="aggregation !== 'percentiles' && aggregation !== 'count'">
                <span class="text-(--ui-text-dimmed)">of</span>
                <OptionMenu v-model="field" :options="fieldOptions" heading="Of the point's">
                  <button type="button" :class="PICKER" aria-label="Field">
                    <KeyTypeMark type="number" /><span class="font-mono">{{ field }}</span><Icon :icon="ChevronDownIcon" class="size-3.5 text-(--ui-text-dimmed)" />
                  </button>
                </OptionMenu>
              </template>
              <span class="text-(--ui-text-dimmed)">grouped by</span>
              <OptionMenu v-model="groupBy" :options="groupOptions" heading="A line per">
                <button type="button" :class="PICKER" aria-label="Group by">
                  <Icon :icon="GroupIcon" class="size-3.5 text-(--ui-text-muted)" /><span :class="groupBy !== NO_GROUP && groupBy !== '$metadata.service' && 'font-mono'">{{ groupLabelOf(groupBy) }}</span
                  ><Icon :icon="ChevronDownIcon" class="size-3.5 text-(--ui-text-dimmed)" />
                </button>
              </OptionMenu>
            </div>
            <MetricFilters v-model="filters" :keys="attributeKeys" />
            <p v-if="TYPE_NOTES[selected.type]" class="text-xs text-(--ui-text-muted)">{{ TYPE_NOTES[selected.type] }}</p>
            <p v-if="!isEngine" class="text-xs text-(--ui-text-muted)">
              <template v-if="aggregation === 'percentiles'">Percentiles are interpolated inside the histogram buckets, after differencing cumulative counts per series.</template>
              <template v-else>Worked out per series from consecutive points; a counter restart counts from zero.</template>
              {{ chartNote }}
            </p>
          </div>

          <div class="relative border-b border-(--ui-border) px-3 py-4 transition-opacity sm:px-6" :class="{ 'opacity-60': loadingChart && !!calculations }">
            <p v-if="chartError" class="flex items-center gap-2 text-sm text-(--ui-error)"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ chartError }}</p>
            <USkeleton v-else-if="!calculations" class="h-[320px] w-full" />
            <p v-else-if="empty" class="flex h-64 items-center justify-center text-sm text-(--ui-text-muted)">No data for these settings in this range</p>
            <TimeSeriesChart
              v-else
              bare
              :title="chartTitle"
              :data="charts"
              :y-label="AXIS_LABELS[aggregation]"
              :height="340"
              :markers="markers"
              :share-query="isEngine ? (explorerQuery ?? undefined) : undefined"
              :share-title="chartTitle"
            />
          </div>
          <!-- Each series' value over the range, as under Explorer's charts: the swatch is its colour above. -->
          <AggregateTable v-if="calculations && !empty && !chartError" :calculations="charts" />
        </template>
      </section>
    </div>

    <AddToDashboardModal v-if="explorerQuery" v-model:open="addOpen" :query="explorerQuery" :saved-name="selected ? `${aggregation} of ${selected.name}` : null" />
  </div>
</template>

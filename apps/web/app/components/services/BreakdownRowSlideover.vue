<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import TimeSeriesChart from "~/components/charts/TimeSeriesChart.vue";
import ResizableSlideover from "~/components/ResizableSlideover.vue";
import TraceScatter from "~/components/telemetry/results/TraceScatter.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useApi } from "~/composables/useApi";
import { useTracePanel } from "~/composables/useTracePanel";
import { getApiError } from "~/utils/api-types";
import type { Marker } from "~/utils/markers-types";
import { siblingIds } from "~/utils/panel-links";
import { ActivityIcon, AlertCircleIcon, ChartLineIcon, CircleXIcon, HashIcon, Timer02Icon, TriangleAlertIcon } from "~/utils/icons";
import { type Breakdown, BREAKDOWN_LABELS, breakdownQuery, type BreakdownRow, exploreLink, formatMs, formatPercent, formatRate, type ServiceMetric } from "~/utils/services-types";
import { buildQueryRequest, encodeExplorerQuery, resolveTimeframe, type TimeRange } from "~/utils/telemetry/query";
import { type ChartCalculation, type TelemetryQueryResult, toChartCalculations, tracePoints } from "~/utils/telemetry/results";
const wp = useWorkspacePath();

// One row of a service's breakdown (an endpoint, an operation, a dependency): its numbers, its requests, errors
// and p90 latency over time, and its traces, each a point that opens the trace panel. Back and forward step
// through the table's rows as shown; Open in Explorer leaves for the full query.
const props = defineProps<{
  service: string;
  breakdown: Breakdown;
  groupKeys: Array<{ column: string; key: string }>;
  rows: BreakdownRow[];
  range: TimeRange;
  markers?: Marker[];
}>();
const row = defineModel<BreakdownRow | null>("row", { required: true });
const ONE: Record<Breakdown, string> = { endpoints: "endpoint", operations: "operation", dependencies: "dependency" };

const open = computed({
  get: () => row.value !== null,
  set: (value: boolean) => {
    if (!value) row.value = null;
  },
});

const rowId = (item: BreakdownRow) => props.groupKeys.map((group) => item.groups[group.column] ?? "").join("\u0000");
const nameColumn = computed(() => breakdownNameColumn(props.groupKeys.map((group) => group.column)));
const title = computed(() => (row.value && nameColumn.value ? (row.value.groups[nameColumn.value] ?? "–") : ""));
// The other columns (method, kind, system…) describe the row under its name.
const details = computed(() =>
  row.value
    ? props.groupKeys
        .filter((group) => group.column !== nameColumn.value)
        .map((group) => row.value?.groups[group.column])
        .filter(Boolean)
    : [],
);

const neighbours = computed(() => (row.value ? siblingIds(props.rows, rowId(row.value), rowId) : { previous: null, next: null }));
const step = (id: string | null) => {
  const next = id ? props.rows.find((item) => rowId(item) === id) : undefined;
  if (next) row.value = next;
};

const query = (metric: ServiceMetric) => (row.value ? breakdownQuery(props.service, props.breakdown, props.groupKeys, metric, props.range, row.value) : null);
const exploreTo = computed(() => {
  const q = query("requests");
  return wp(q ? exploreLink(q, encodeExplorerQuery) : "/explore");
});

const facts = computed(() => {
  const r = row.value;
  if (!r) return [];
  return [
    { label: "Requests", icon: HashIcon, value: r.requests.toLocaleString("en-US") },
    { label: "RPS", icon: ActivityIcon, value: formatRate(r.perMinute) },
    { label: "Errors", icon: CircleXIcon, value: r.errors.toLocaleString("en-US") },
    { label: "Error rate", icon: TriangleAlertIcon, value: formatPercent(r.errorRate) },
    { label: "p50", icon: Timer02Icon, value: formatMs(r.p50) },
    { label: "p90", icon: Timer02Icon, value: formatMs(r.p90) },
    { label: "p99", icon: Timer02Icon, value: formatMs(r.p99) },
  ];
});

// The three charts and the traces, each its own query against the row's filters.
const CHARTS: Array<{ metric: ServiceMetric; title: string }> = [
  { metric: "requests", title: "Requests" },
  { metric: "errors", title: "Errors" },
  { metric: "p90", title: "p90 latency" },
];
const api = useApi();
const charts = ref<Array<{ title: string; data: ChartCalculation[]; metric: ServiceMetric }> | null>(null);
const traces = ref<TelemetryQueryResult["traces"] | null>(null);
const window = ref<{ from: number; to: number }>({ from: 0, to: 0 });
const failed = ref<string | null>(null);
let runId = 0;

async function load() {
  const id = ++runId;
  charts.value = null;
  traces.value = null;
  failed.value = null;
  if (!row.value) return;
  const now = Date.now();
  window.value = resolveTimeframe(props.range, now);
  try {
    const requestsQuery = query("requests");
    const [chartResults, traceResult] = await Promise.all([
      Promise.all(CHARTS.map((chart) => api.telemetry.query(buildQueryRequest(query(chart.metric)!, { now })))),
      requestsQuery ? api.telemetry.query(buildQueryRequest({ ...requestsQuery, view: "traces" }, { now })) : null,
    ]);
    if (id !== runId) return;
    charts.value = CHARTS.map((chart, index) => ({ title: chart.title, metric: chart.metric, data: toChartCalculations(chartResults[index]?.calculations ?? []) }));
    traces.value = traceResult?.traces ?? [];
  } catch (cause) {
    if (id === runId) failed.value = getApiError("Loglane could not load this row.", cause).message;
  }
}
watch([row, () => props.range], load, { deep: true, immediate: true });

const points = computed(() => tracePoints(traces.value ?? []));
const { openTrace } = useTracePanel();
function openPoint(traceId: string) {
  const list = [...(traces.value ?? [])].sort((a, b) => b.traceStartMs - a.traceStartMs);
  const trace = list.find((item) => item.traceId === traceId);
  if (trace) openTrace(trace, { list });
}

const menu = computed(() => [[{ label: "Open in Explorer", icon: ChartLineIcon, onSelect: () => void navigateTo(exploreTo.value) }]]);
</script>

<template>
  <ResizableSlideover
    v-model:open="open"
    storage-key="service-breakdown-row"
    :default-width="640"
    :title="title"
    :can-previous="!!neighbours.previous"
    :can-next="!!neighbours.next"
    :previous-label="`Previous ${ONE[breakdown]}`"
    :next-label="`Next ${ONE[breakdown]}`"
    :menu="menu"
    @previous="step(neighbours.previous)"
    @next="step(neighbours.next)"
  >
    <template #title>
      <p class="truncate font-mono text-base font-semibold text-(--ui-text-highlighted)" :title="title">{{ title }}</p>
    </template>
    <template v-if="details.length" #subtitle>{{ details.join(" · ") }}</template>

    <div v-if="row" class="flex flex-col divide-y divide-(--ui-border)">
      <div class="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
        <Button variant="secondary" size="sm" :to="exploreTo"><Icon :icon="ChartLineIcon" />Open in Explorer</Button>
      </div>
      <dl class="grid grid-cols-2 gap-x-8 gap-y-2.5 px-4 py-4 text-sm sm:px-5">
        <div v-for="fact in facts" :key="fact.label" class="flex min-w-0 items-center justify-between gap-3">
          <dt class="flex min-w-0 items-center gap-1.5 text-(--ui-text-muted)"><Icon :icon="fact.icon" class="size-4 shrink-0 text-(--ui-text-dimmed)" />{{ fact.label }}</dt>
          <dd class="shrink-0 font-mono tabular-nums text-(--ui-text)"><Quantity :text="fact.value" /></dd>
        </div>
      </dl>
      <div v-if="failed" class="flex items-center gap-2 bg-(--ui-error)/5 px-4 py-3 text-sm text-(--ui-error) sm:px-5"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ failed }}</div>
      <template v-else-if="!charts">
        <div v-for="n in 4" :key="n" class="flex flex-col gap-2 px-4 py-4 sm:px-5"><USkeleton class="h-4 w-32" /><USkeleton class="h-[160px] w-full" /></div>
      </template>
      <template v-else>
        <div class="min-w-0 px-4 py-4 sm:px-5">
          <TraceScatter v-if="points.length" bare :points="points" :from="window.from" :to="window.to" :markers="markers" :share-query="query('requests') ?? undefined" :share-title="`Traces · ${title}`" @select="openPoint" />
          <p v-else class="py-6 text-center text-sm text-(--ui-text-muted)">No traces in this range.</p>
        </div>
        <div v-for="chart in charts" :key="chart.metric" class="min-w-0 px-4 py-4 sm:px-5">
          <TimeSeriesChart bare :title="chart.title" :tone="chart.metric === 'errors' ? 'error' : undefined" :data="chart.data" :height="160" :markers="markers" :share-query="query(chart.metric) ?? undefined" :share-title="`${chart.title} · ${title}`" />
        </div>
      </template>
    </div>
  </ResizableSlideover>
</template>

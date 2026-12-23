<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import TimeSeriesChart from "~/components/charts/TimeSeriesChart.vue";
import QueryControls from "~/components/telemetry/QueryControls.vue";
import { Icon } from "~/components/ui/icon";
import { useServicesApi } from "~/composables/api/services";
import { useApi } from "~/composables/useApi";
import { getApiError } from "~/utils/api-types";
import { ActivityIcon, AlertCircleIcon, GaugeIcon, TriangleAlertIcon } from "~/utils/icons";
import { type DeltaTone, formatSpan, IMPACT_WINDOW_MS, type ImpactStats, impactStats, impactWindows, type Marker, markerActivityQuery, metricDelta } from "~/utils/markers-types";
import { ERROR_FILTER, exploreLink, formatMs, formatPercent, formatRate, type ServiceMetric, serviceQuery, servicesQuery } from "~/utils/services-types";
import { buildQueryRequest, encodeExplorerQuery, type ExplorerQuery, requestFilters, type TimeRange } from "~/utils/telemetry/query";
import { groupSignature, type TelemetryCalculation, toChartCalculations } from "~/utils/telemetry/results";
const wp = useWorkspacePath();

// What the marker did: throughput, error rate and p90 latency in the half hour before it against the half
// hour after it (from the services API, as the service page measures them), then the events around it.
const props = defineProps<{ marker: Marker; gutter: string }>();

const servicesApi = useServicesApi();
const telemetry = useApi().telemetry;

type Side = { stats: ImpactStats; window: { from: number; to: number } };
// undefined while loading; `after` null when none of the after window has happened yet.
const impact = ref<{ before: Side; after: Side | null; basis: "entry" | "all" } | undefined>(undefined);
const impactError = ref<string | null>(null);

async function windowStats(window: { from: number; to: number }, service: string | null) {
  const range: TimeRange = { kind: "absolute", ...window };
  const result = await servicesApi.list(range, service ? { service } : {});
  const services = service ? result.services.filter((summary) => summary.service === service) : result.services;
  return { stats: impactStats(services, window.to - window.from), basis: services[0]?.basis ?? "entry" };
}

let runId = 0;
async function loadImpact() {
  const id = ++runId;
  impact.value = undefined;
  impactError.value = null;
  const { before, after } = impactWindows(props.marker, Date.now());
  try {
    const [b, a] = await Promise.all([windowStats(before, props.marker.service), after ? windowStats(after, props.marker.service) : Promise.resolve(null)]);
    if (id !== runId) return;
    impact.value = { before: { stats: b.stats, window: before }, after: a && after ? { stats: a.stats, window: after } : null, basis: a?.basis ?? b.basis };
  } catch (error) {
    if (id === runId) impactError.value = getApiError("The before and after numbers did not load.", error).message;
  }
}

// The charts around it: events, errors and p90 latency over the same window, all three on one scope that
// the filter and group-by row narrows in place. It starts on the marker's service, as a chip you can remove.
const scope = ref<ExplorerQuery>(markerActivityQuery(props.marker));

type ChartKind = "events" | "errors" | "latency";
const CHARTS: Array<{ kind: ChartKind; title: string; yLabel: string }> = [
  { kind: "events", title: "Events", yLabel: "Events" },
  { kind: "errors", title: "Errors", yLabel: "Errors" },
  { kind: "latency", title: "p90 latency", yLabel: "p90 duration (ms)" },
];

function chartQuery(kind: ChartKind): ExplorerQuery {
  const base = scope.value;
  if (kind === "errors") return { ...base, filters: [...base.filters, ERROR_FILTER], filterCombination: "and", calculations: [{ operator: "count" }] };
  if (kind === "latency") return { ...base, calculations: [{ operator: "p90", key: "$metadata.duration", keyType: "number" }] };
  return { ...base, calculations: [{ operator: "count" }] };
}

// An OR scope cannot take the error filter on top, so errors are counted only with AND filters.
const errorsNeedAnd = computed(() => scope.value.filterCombination === "or" && requestFilters(scope.value.filters).length > 1);

const results = ref<Partial<Record<ChartKind, TelemetryCalculation[]>>>({});
const chartErrors = ref<Partial<Record<ChartKind, string>>>({});
let activityRun = 0;
async function loadActivity() {
  const id = ++activityRun;
  results.value = {};
  chartErrors.value = {};
  const now = Date.now();
  await Promise.all(
    CHARTS.map(async ({ kind, title }) => {
      if (kind === "errors" && errorsNeedAnd.value) return;
      try {
        const result = await telemetry.query(buildQueryRequest(chartQuery(kind), { now }));
        if (id === activityRun) results.value = { ...results.value, [kind]: result.calculations ?? [] };
      } catch (error) {
        if (id === activityRun) chartErrors.value = { ...chartErrors.value, [kind]: getApiError(`The ${title.toLowerCase()} chart did not load.`, error).message };
      }
    }),
  );
}

watch(
  () => [props.marker.id, props.marker.startTime, props.marker.endTime, props.marker.service],
  () => {
    scope.value = markerActivityQuery(props.marker);
    void loadImpact();
  },
  { immediate: true },
);
// Reload when what the query sends changes: a filter still missing its value changes nothing yet.
watch(
  () => JSON.stringify([requestFilters(scope.value.filters), scope.value.filterCombination, scope.value.groupBys, scope.value.range]),
  () => void loadActivity(),
  { immediate: true },
);

const chartMarkers = computed(() => [props.marker]);
// One colour per group across the three charts, in the order the events chart ranks them.
const groupOrder = computed(() => (results.value.events?.[0]?.aggregates ?? []).map((aggregate) => groupSignature(aggregate.groups)));
const charts = computed(() =>
  CHARTS.map((chart) => ({
    ...chart,
    data: results.value[chart.kind] ? toChartCalculations(results.value[chart.kind] ?? []) : null,
    error: chartErrors.value[chart.kind],
    query: chartQuery(chart.kind),
  })),
);
const exploreScope = computed(() => wp({ path: "/explore", query: { q: encodeExplorerQuery(chartQuery("events")) } }));

const TONE_CLASS: Record<DeltaTone, string> = {
  worse: "text-(--ui-error)",
  better: "text-(--ui-success)",
  same: "text-(--ui-text-muted)",
  neutral: "text-(--ui-text-muted)",
};

// Each stat opens Explorer on its metric over both windows, so the shift shows on one chart.
function href(metric: ServiceMetric) {
  const current = impact.value;
  if (!current) return undefined;
  const range: TimeRange = { kind: "absolute", from: current.before.window.from, to: current.after?.window.to ?? current.before.window.to };
  const service = props.marker.service;
  return exploreLink(service ? serviceQuery(service, current.basis, metric, range) : servicesQuery(metric, range), encodeExplorerQuery);
}

const stats = computed(() => {
  const current = impact.value;
  if (!current) return [];
  const before = current.before.stats;
  const after = current.after?.stats;
  return [
    {
      label: "RPS",
      icon: ActivityIcon,
      metric: "requests" as const,
      before: formatRate(before.perMinute),
      after: after ? formatRate(after.perMinute) : "—",
      delta: metricDelta(before.perMinute, after?.perMinute, { kind: "relative", worseWhen: "none" }),
    },
    {
      label: "Error rate",
      icon: TriangleAlertIcon,
      metric: "errors" as const,
      before: formatPercent(before.errorRate),
      after: after ? formatPercent(after.errorRate) : "—",
      delta: metricDelta(before.requests ? before.errorRate : null, after?.requests ? after.errorRate : null, { kind: "points", worseWhen: "up" }),
    },
    {
      label: props.marker.service ? "p90 latency" : "p90 latency (slowest service)",
      icon: GaugeIcon,
      metric: "p90" as const,
      before: formatMs(before.p90),
      after: after ? formatMs(after.p90) : "—",
      delta: metricDelta(before.p90, after?.p90, { kind: "relative", worseWhen: "up" }),
    },
  ];
});

const afterNote = computed(() => {
  const after = impact.value?.after;
  if (!impact.value) return "";
  if (!after) return props.marker.endTime === null ? "Nothing after it yet." : "It has not ended yet.";
  const length = after.window.to - after.window.from;
  return length < IMPACT_WINDOW_MS ? `After: the first ${formatSpan(length)} so far.` : "";
});
const empty = computed(() => impact.value && impact.value.before.stats.requests === 0 && (impact.value.after?.stats.requests ?? 0) === 0);
</script>

<template>
  <div class="flex flex-col">
    <section class="flex flex-col border-b border-(--ui-border)" aria-label="Before and after">
      <div class="flex flex-col gap-0.5 border-b border-(--ui-border) py-3" :class="gutter">
        <h3 class="text-xs font-medium text-(--ui-text-highlighted)">Before and after{{ marker.service ? ` in ${marker.service}` : " across all services" }}</h3>
        <p class="text-xs text-(--ui-text-muted)">
          The {{ formatSpan(IMPACT_WINDOW_MS) }} before it {{ marker.endTime === null ? "against the same after it" : "started against the same after it ended" }}, on the spans entering
          {{ marker.service ? "the service" : "each service" }}. {{ afterNote }}
        </p>
      </div>
      <div v-if="impactError" class="flex items-center gap-2 bg-(--ui-error)/5 py-3 text-sm text-(--ui-error)" :class="gutter">
        <Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ impactError }}
      </div>
      <div v-else class="@container overflow-hidden">
        <div class="-mr-px -mb-px grid grid-cols-1 @md:grid-cols-3">
          <template v-if="!impact">
            <div v-for="n in 3" :key="n" class="flex flex-col gap-2 border-r border-b border-(--ui-border) py-3" :class="gutter">
              <USkeleton class="h-3 w-20" /><USkeleton class="h-6 w-28" /><USkeleton class="h-3 w-16" />
            </div>
          </template>
          <template v-else>
            <NuxtLink
              v-for="stat in stats"
              :key="stat.label"
              :to="wp(href(stat.metric))"
              class="group flex min-w-0 flex-col gap-1 border-r border-b border-(--ui-border) py-3 hover:bg-(--ui-bg-hover)"
              :class="gutter"
            >
              <span class="flex items-center gap-1 text-xs text-(--ui-text-muted)"><Icon :icon="stat.icon" class="size-3.5 text-(--ui-text-dimmed)" />{{ stat.label }}</span>
              <span class="flex items-baseline gap-2 font-mono tabular-nums">
                <Quantity class="text-xs text-(--ui-text-muted)" :text="stat.before" />
                <span class="text-xs text-(--ui-text-dimmed)">→</span>
                <Quantity class="text-lg font-semibold text-(--ui-text-highlighted)" :text="stat.after" />
              </span>
              <span class="font-mono text-xs tabular-nums" :class="TONE_CLASS[stat.delta.tone]">{{ stat.delta.label }}</span>
            </NuxtLink>
          </template>
        </div>
      </div>
      <p v-if="empty" class="border-t border-(--ui-border) py-2 text-xs text-(--ui-text-muted)" :class="gutter">No spans in either window{{ marker.service ? ` for ${marker.service}` : "" }}.</p>
    </section>

    <section class="flex flex-col" aria-label="Around this marker">
      <div class="flex flex-col gap-3 border-b border-(--ui-border) py-3" :class="gutter">
        <div class="flex items-center justify-between gap-3">
          <h3 class="text-xs font-medium text-(--ui-text-highlighted)">Around it</h3>
          <UButton :to="exploreScope" color="neutral" variant="ghost" size="xs" class="-mr-2 text-(--ui-text-muted)">Open in Explorer</UButton>
        </div>
        <QueryControls v-model="scope" />
      </div>
      <div v-for="chart in charts" :key="chart.kind" class="flex flex-col gap-2 border-b border-(--ui-border) py-4 last:border-b-0" :class="gutter">
        <h4 v-if="!chart.data" class="text-sm font-medium text-(--ui-text-highlighted)">{{ chart.title }}</h4>
        <p v-if="chart.kind === 'errors' && errorsNeedAnd" class="flex h-24 items-center justify-center text-center text-xs text-(--ui-text-muted)">Errors are counted with AND filters. Switch the filters to AND to see them.</p>
        <p v-else-if="chart.error" class="flex items-center gap-2 text-sm text-(--ui-error)"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ chart.error }}</p>
        <USkeleton v-else-if="!chart.data" class="h-40 w-full" />
        <TimeSeriesChart
          v-else
          bare
          :title="chart.title"
          :tone="chart.kind === 'errors' ? 'error' : undefined"
          :data="chart.data"
          :y-label="chart.yLabel"
          :height="160"
          :markers="chartMarkers"
          :group-order="groupOrder"
          :share-query="chart.query"
          :share-title="`${chart.title} around ${marker.name}`"
        />
      </div>
    </section>
  </div>
</template>

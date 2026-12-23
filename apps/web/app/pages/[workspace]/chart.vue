<script setup lang="ts">
import ChartShareMenu from "~/components/charts/ChartShareMenu.vue";
import StackedBar from "~/components/charts/StackedBar.vue";
import TimeSeriesChart from "~/components/charts/TimeSeriesChart.vue";
import TraceScatter from "~/components/telemetry/results/TraceScatter.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useApi } from "~/composables/useApi";
import { useBreadcrumbLabel } from "~/composables/useBreadcrumbs";
import { provideChartZoom } from "~/composables/useChartZoom";
import { useMarkers } from "~/composables/useMarkers";
import { getApiError } from "~/utils/api-types";
import { type ChartExportData, type ChartLink, decodeChartLink, encodeChartLink } from "~/utils/chart-share";
import { AlertCircleIcon, ArrowUpRight01Icon, ChartLineIcon, Clock01Icon } from "~/utils/icons";
import { buildQueryRequest, encodeExplorerQuery, resolveTimeframe } from "~/utils/telemetry/query";
import { type CategorySeries, countSeries, type TelemetryQueryResult, toChartCalculations, tracePoints } from "~/utils/telemetry/results";
import { useTracePanel } from "~/composables/useTracePanel";
const wp = useWorkspacePath();

// One shared chart, decoded from `?c=` (base64url JSON written by a chart's Share › Copy link): the query,
// its absolute window, how to draw it and whether markers show. The page runs the query as Explorer does
// and draws the chart full width, with the same Share menu.
definePageMeta({ layout: "app", middleware: ["auth"] });

const route = useRoute();
const router = useRouter();
const api = useApi();

const link = computed<ChartLink | null>(() => decodeChartLink(route.query.c));
const title = computed(() => (link.value ? link.value.title || "Untitled chart" : "Invalid chart link"));
useSeoMeta({ title: () => `${title.value} · Loglane` });
useBreadcrumbLabel(() => title.value);

// The link's window is absolute, so "now" only matters for an old link written with a relative range.
const timeframe = computed(() => (link.value ? resolveTimeframe(link.value.query.range, Date.now()) : null));

const result = ref<TelemetryQueryResult | null>(null);
const error = ref<string | null>(null);
const loading = ref(false);
let runId = 0;

async function run() {
  const current = link.value;
  const id = ++runId;
  result.value = null;
  error.value = null;
  if (!current) return;
  loading.value = true;
  try {
    const next = await api.telemetry.query(buildQueryRequest(current.query, { now: Date.now() }));
    if (id === runId) result.value = next;
  } catch (err) {
    if (id === runId) error.value = getApiError("The query failed.", err).message;
  } finally {
    if (id === runId) loading.value = false;
  }
}
watch(() => route.query.c, run, { immediate: true });

// Dragging across the chart narrows the window: the link is rewritten, so the URL stays shareable.
provideChartZoom((from, to) => {
  if (!link.value) return;
  void router.replace({ query: { ...route.query, c: encodeChartLink({ ...link.value, query: { ...link.value.query, range: { kind: "absolute", from, to } } }) } });
});

const markersShown = ref(true);
watch(
  () => link.value?.markers,
  (shown) => {
    markersShown.value = shown ?? true;
  },
  { immediate: true },
);
const { markers } = useMarkers(timeframe);

// ---------- what each kind draws ----------

const run_ = computed(() => result.value?.run.timeframe ?? timeframe.value ?? { from: 0, to: 0 });
const spanMs = computed(() => run_.value.to - run_.value.from);

const charts = computed(() => toChartCalculations(result.value?.calculations ?? []));

// Bars are the events histogram, or each calculation's total per bucket for a calculations query.
const barSeries = computed<CategorySeries[]>(() => {
  const events = result.value?.events?.series;
  if (events?.length) return countSeries(events, spanMs.value);
  return (result.value?.calculations ?? []).flatMap((calculation) => countSeries(calculation.series, spanMs.value).map((s) => ({ ...s, name: calculation.alias })));
});
const barPoints = computed(() => result.value?.events?.series ?? result.value?.calculations?.[0]?.series ?? []);
const barTimes = computed(() => barPoints.value.map((point) => new Date(point.time).getTime()));
const barBucketMs = computed(() => {
  const [first, second] = barTimes.value;
  return first !== undefined && second !== undefined ? second - first : spanMs.value;
});

const points = computed(() => tracePoints(result.value?.traces ?? []));
// A point on the scatter opens its trace in the app's trace panel, stepping through the traces newest first.
const { openTrace } = useTracePanel();
function openPoint(traceId: string) {
  const traces = [...(result.value?.traces ?? [])].sort((a, b) => b.traceStartMs - a.traceStartMs);
  const trace = traces.find((item) => item.traceId === traceId);
  if (trace) openTrace(trace, { list: traces });
}

const empty = computed(() => {
  if (!result.value || !link.value) return false;
  if (link.value.kind === "scatter") return points.value.length === 0;
  if (link.value.kind === "bars") return barSeries.value.every((s) => s.data.length === 0);
  return !charts.value.some((chart) => chart.aggregates.length > 0 || chart.series.length > 0);
});

// The header's Share menu asks the drawn chart for its data, so both menus export the same JSON.
const chart = ref<{ shareData: () => ChartExportData } | null>(null);
const chartFrame = ref<HTMLElement | null>(null);
const headerShareData = (): ChartExportData => chart.value?.shareData() ?? { kind: link.value?.kind ?? "timeseries", from: run_.value.from, to: run_.value.to, series: [] };

const exploreTo = computed(() => wp(link.value ? { path: "/explore", query: { q: encodeExplorerQuery(link.value.query) } } : "/explore"));
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader :title="title" :description="link ? undefined : 'This link does not hold a chart Loglane can read.'" bordered>
      <template v-if="link && timeframe" #meta>
        <MetaItem :icon="Clock01Icon">
          <Timestamp :date="timeframe.from" format="absolute" />
          <span class="mx-1">to</span>
          <Timestamp :date="timeframe.to" format="absolute" />
        </MetaItem>
      </template>
      <template v-if="link" #actions>
        <Button variant="secondary" size="sm" :to="exploreTo"><Icon :icon="ChartLineIcon" />Open in Explorer</Button>
      </template>
    </PageHeader>
    <!-- Share lives in the top bar beside the breadcrumb, as on every page that can be shared. -->
    <Teleport v-if="link" to="#breadcrumb-actions" defer>
      <ChartShareMenu
        labelled
        :title="title"
        :kind="link.kind"
        :query="link.query"
        :markers="markersShown"
        :data="headerShareData"
        :target="() => chartFrame"
      />
    </Teleport>

    <div v-if="!link" class="flex flex-col items-center gap-3 border-b border-(--ui-border) px-3 py-16 text-center sm:px-6">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-text-dimmed)" />
      <div>
        <p class="text-sm font-medium text-(--ui-text-highlighted)">{{ route.query.c ? "This chart link is broken" : "No chart in this link" }}</p>
        <p class="mt-1 max-w-md text-sm text-pretty text-(--ui-text-muted)">
          The link may have been cut short when it was pasted. Ask for it again, or copy a new one from a chart's Share menu.
        </p>
      </div>
      <Button variant="secondary" size="sm" :to="wp('/explore')"><Icon :icon="ChartLineIcon" />Go to Explorer</Button>
    </div>

    <div v-else-if="error" class="border-b border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">{{ error }}</div>

    <div v-else ref="chartFrame" class="border-b border-(--ui-border) px-3 py-4 sm:px-6">
      <USkeleton v-if="loading || !result" class="h-[420px] w-full rounded-md" />
      <p v-else-if="empty" class="flex h-[420px] items-center justify-center text-sm text-(--ui-text-muted)">No data in this range</p>
      <TraceScatter
        v-else-if="link.kind === 'scatter'"
        ref="chart"
        v-model:markers-shown="markersShown"
        :points="points"
        :from="run_.from"
        :to="run_.to"
        :markers="markers"
        :share-query="link.query"
        :share-title="title"
        bare
        @select="openPoint"
      />
      <StackedBar
        v-else-if="link.kind === 'bars'"
        ref="chart"
        v-model:markers-shown="markersShown"
        title=""
        y-axis-label="Events"
        :series="barSeries"
        :times="barTimes"
        :bucket-ms="barBucketMs"
        :markers="markers"
        :height="420"
        :share-query="link.query"
        :share-title="title"
        bare
      />
      <TimeSeriesChart
        v-else
        ref="chart"
        v-model:markers-shown="markersShown"
        :data="charts"
        :height="420"
        :markers="markers"
        :share-query="link.query"
        :share-title="title"
        bare
      />
    </div>
  </div>
</template>

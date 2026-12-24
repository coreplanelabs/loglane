<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui";
import type { Timeframe } from "@loglane/telemetry/query";
import HeatmapChart from "~/components/charts/HeatmapChart.vue";
import TimeSeriesChart from "~/components/charts/TimeSeriesChart.vue";
import AggregateTable from "~/components/telemetry/results/AggregateTable.vue";
import OutliersPanel from "~/components/telemetry/results/OutliersPanel.vue";
import type { OutlierSelection, OutliersResult } from "@loglane/telemetry/query";
import { useShownResults } from "~/composables/useResultsSnapshot";
import { boxSelection, type HeatmapBox, selectionBox } from "~/utils/heatmap";
import { decodeOutliers, encodeOutliers } from "~/utils/outliers";
import { provideSeriesHighlight } from "~/composables/useSeriesHighlight";
import { useChartPalette } from "~/composables/useChartPalette";
import { useMarkers } from "~/composables/useMarkers";
import { LIST_TABLE_UI } from "~/utils/table-rows";
import { sortHeader, type SortingState } from "~/utils/table-sort";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import { type AggregateRow, aggregateRows, axisCalculationLabel, formatValue, type TelemetryCalculation, toChartCalculations } from "~/utils/telemetry/results";

// `query` is the query that drew these results: the chart's Share menu links back to it. With it and the
// run's `timeframe`, a box dragged on a heatmap opens Outliers under it. A snapshot page passes neither,
// but `frozen`: the Outliers comparison saved with the results, drawn under the first chart.
const props = defineProps<{
  calculations: TelemetryCalculation[];
  query?: ExplorerQuery;
  timeframe?: Timeframe;
  frozen?: { outliers: { selection: OutlierSelection; result: OutliersResult } | null };
  // Explorer's own page: the open comparison is kept in the URL (`outliers=`), so a link or a reload opens it.
  urlState?: boolean;
}>();

const { color } = useChartPalette();

const charts = computed(() => toChartCalculations(props.calculations));
// The markers of the span the results cover, drawn on the chart.
const span = computed(() => {
  const times = charts.value.flatMap((chart) => chart.series.map((point) => new Date(point.time).getTime())).filter(Number.isFinite);
  return times.length > 1 ? { from: Math.min(...times), to: Math.max(...times) } : null;
});
// A snapshot page provides the markers frozen with it (provideFrozenMarkers); elsewhere they are fetched.
const { markers } = useMarkers(span);
// A heatmap has no single value per group: the table lists its summary instead (count and exact percentiles of
// its key), next to the other calculations.
const tabular = computed(() => props.calculations.flatMap((calculation) => (calculation.heatmap ? (calculation.summary ?? []) : [calculation])));
const rows = computed(() => aggregateRows(tabular.value));
// Every group in the order the table lists them, across all calculations, so a group has one colour everywhere.
const groupOrder = computed(() => rows.value.map((row) => row.id));
// One chart per calculation: a count and a duration have different units, so they never share a y-axis.
// A group keeps its index in every chart, so its colour matches across them and in the table below.
const panels = computed(() =>
  charts.value.map((chart, index) => ({
    chart,
    title: props.calculations[index]?.alias ?? "Explorer",
    heatmap: props.calculations[index]?.heatmap,
    // The share link redraws this chart alone: the query with only this calculation.
    query: props.query && props.query.calculations.length === charts.value.length ? { ...props.query, calculations: [props.query.calculations[index]!] } : props.query,
  })),
);
// ---------- heatmaps and their outliers ----------

// Durations read in milliseconds. Without the query (a public snapshot) the calculation's name says what it measures.
const unitOf = (key: string | undefined) => (key && /duration/i.test(key) ? " ms" : undefined);
const heatmapKey = (index: number) => props.query?.calculations[index]?.key;
// One box at a time, on the heatmap it was drawn on; new results clear it.
const boxes = ref<Record<number, HeatmapBox | null>>({});
// What Outliers explains, fixed when "Find outliers" is picked: redrawing the box does not rerun it.
const explained = ref<{ index: number; selection: OutlierSelection; unit?: string } | null>(null);

// On Explorer's page the comparison lives in the URL: new results (a first draw, a refresh, Back to an earlier
// query) open whatever the URL holds, and a new query's URL holds none. A link whose chart no longer exists,
// or whose box was on another field, opens nothing.
// One group lit up across the charts and the table under them.
provideSeriesHighlight();

const route = useRoute();
const router = useRouter();
function fromUrl(): typeof explained.value {
  if (!props.urlState) return null;
  const open = decodeOutliers(route.query.outliers);
  const calculation = open ? props.query?.calculations[open.index] : undefined;
  if (!open || !calculation || (open.selection.key && open.selection.key !== calculation.key)) return null;
  return { index: open.index, selection: open.selection, unit: open.selection.key ? unitOf(open.selection.key) : undefined };
}
// The comparison the URL holds, with its box drawn again on the heatmap it came from.
function openFromUrl() {
  const open = fromUrl();
  explained.value = open;
  const heatmap = open ? props.calculations[open.index]?.heatmap : undefined;
  const box = open && heatmap ? selectionBox(heatmap, open.selection) : null;
  boxes.value = open && box ? { [open.index]: box } : {};
}
openFromUrl();
watch(() => props.calculations, openFromUrl);
watch(explained, (next) => {
  if (!props.urlState) return;
  const outliers = next ? encodeOutliers({ index: next.index, selection: next.selection }) : undefined;
  if (route.query.outliers !== outliers) void router.replace({ query: { ...route.query, outliers } });
});
function setBox(index: number, box: HeatmapBox | null) {
  boxes.value = box ? { [index]: box } : {};
}
const canExplain = computed(() => !!(props.query && props.timeframe));
function explainBox(index: number) {
  const heatmap = props.calculations[index]?.heatmap;
  const key = heatmapKey(index);
  const box = boxes.value[index];
  if (!heatmap || !key || !box) return;
  explained.value = { index, selection: boxSelection(heatmap, box, key), unit: unitOf(key) };
}
// A span dragged on a line chart: its time only.
function explainSpan(index: number, range: { from: number; to: number }) {
  explained.value = { index, selection: { from: range.from, to: range.to } };
}

// What the page's Share menu would freeze: the explorer fills in the query and window on every tab; on this
// one, the comparison open under the charts goes with them.
const shown = useShownResults();
watchEffect(() => {
  if (!shown) return;
  shown.value = props.query && props.timeframe ? { query: props.query, timeframe: props.timeframe, outliers: explained.value?.selection ?? null } : null;
});
</script>

<template>
  <div class="flex flex-col">
    <div v-for="(panel, index) in panels" :key="index" class="border-b border-(--ui-border) last:border-b-0">
      <div class="px-3 py-4 sm:px-6">
        <template v-if="panel.heatmap">
          <div class="mb-2 flex items-baseline justify-between gap-3">
            <p class="text-sm font-medium text-(--ui-text-highlighted)">{{ panel.title }}</p>
            <p v-if="canExplain" class="text-xs text-(--ui-text-dimmed)">Drag a box, or along the time axis, to find outliers</p>
          </div>
          <HeatmapChart
            :heatmap="panel.heatmap"
            :height="panels.length > 1 ? 260 : 340"
            :y-label="axisCalculationLabel(panel.title)"
            :unit="unitOf(heatmapKey(index) ?? panel.title)"
            :selectable="canExplain"
            :outliers="canExplain"
            :query="query"
            :value-key="heatmapKey(index)"
            :box="boxes[index] ?? null"
            @update:box="(box) => setBox(index, box)"
            @outliers="explainBox(index)"
          />
        </template>
        <TimeSeriesChart
          v-else
          :data="[panel.chart]"
          :height="panels.length > 1 ? 240 : 320"
          :markers="markers"
          bare
          :share-query="panel.query"
          :share-title="panel.title"
          :group-order="groupOrder"
          :outliers="canExplain"
          @outliers="(range) => explainSpan(index, range)"
        />
      </div>
      <OutliersPanel
        v-if="index === 0 && frozen?.outliers"
        :selection="frozen.outliers.selection"
        :saved="frozen.outliers.result"
        :unit="frozen.outliers.selection.key ? unitOf(frozen.outliers.selection.key) : undefined"
      />
      <OutliersPanel
        v-else-if="explained?.index === index && query && timeframe"
        :query="query"
        :timeframe="timeframe"
        :selection="explained.selection"
        :unit="explained.unit"
        @close="
          explained = null;
          setBox(index, null);
        "
      />
    </div>
    <AggregateTable :calculations="tabular" :query="query" />
  </div>
</template>

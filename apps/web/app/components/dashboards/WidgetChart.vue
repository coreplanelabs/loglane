<script setup lang="ts">
import HeatmapChart from "~/components/charts/HeatmapChart.vue";
import StackedBar from "~/components/charts/StackedBar.vue";
import { WIDGET_CHART_HEIGHT } from "~/utils/dashboards";
import TimeSeriesChart from "~/components/charts/TimeSeriesChart.vue";
import StatisticWidget from "./StatisticWidget.vue";
import { useChartPalette } from "~/composables/useChartPalette";
import { provideChartShareCompact } from "~/composables/useChartShareCompact";
import type { WidgetType } from "~/utils/api-types";
import type { Marker } from "~/utils/markers-types";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import { aggregateRows, axisCalculationLabel, formatValue, stackedSeries, type TelemetryCalculation, toChartCalculations } from "~/utils/telemetry/results";

// Draws a widget's results as its type. Presentational only: whoever runs the query (a dashboard widget
// with the user's session, or a public share page) passes the calculations in. Null means still loading.
// Markers are drawn on line charts; a public share page passes none. `shareQuery`/`shareTitle` feed the line
// chart's Share menu (the widget's query over the dashboard's range); a public page passes none.
const props = withDefaults(
  defineProps<{
    type: WidgetType;
    calculations: TelemetryCalculation[] | null;
    chartHeight?: number;
    markers?: Marker[];
    shareQuery?: ExplorerQuery;
    shareTitle?: string;
    noShare?: boolean;
    // Take the height the widget gives the chart, instead of chartHeight.
    fill?: boolean;
  }>(),
  {
    chartHeight: WIDGET_CHART_HEIGHT,
    markers: () => [],
    shareQuery: undefined,
    shareTitle: undefined,
    noShare: false,
    fill: false,
  },
);

const { color } = useChartPalette();
// Widgets are small tiles, so their charts share through the icon alone.
provideChartShareCompact();

const empty = computed(() => !!props.calculations && !props.calculations.some((calculation) => calculation.aggregates.length > 0));

// A chart, a big number or bars by group show one calculation at a time, with every group of it; a picker
// switches between them when the query has several (a table shows them all, a column each).
const ONE_AT_A_TIME: WidgetType[] = ["timeseries", "stacked", "bar", "statistic"];
const aliases = computed(() => (props.calculations ?? []).map((calculation) => calculation.alias));
const chosen = ref<string | null>(null);
const picked = computed(() => (chosen.value && aliases.value.includes(chosen.value) ? chosen.value : (aliases.value[0] ?? null)));
const picking = computed(() => ONE_AT_A_TIME.includes(props.type) && aliases.value.length > 1 && !heatmap.value?.heatmap);
const pickItems = computed(() => aliases.value.map((alias) => ({ label: axisCalculationLabel(alias), value: alias })));
const shown = computed(() => (picking.value ? (props.calculations ?? []).filter((calculation) => calculation.alias === picked.value) : (props.calculations ?? [])));
const charts = computed(() => toChartCalculations(shown.value));
// A heatmap widget draws its heatmap calculation; so does a line chart made before Heatmap was a type.
const heatmap = computed(() => props.calculations?.find((calculation) => calculation.heatmap));
const stacked = computed(() => stackedSeries(shown.value));
const rows = computed(() => aggregateRows(shown.value));
const topRows = computed(() => rows.value.slice(0, 10));
const barMax = computed(() => Math.max(0, ...topRows.value.map((row) => row.values[0] ?? 0)));
</script>

<template>
  <!-- Line charts and bars over time hold the picker in their legend row; the others above them. -->
  <USelect
    v-if="picking && !empty && (type === 'bar' || type === 'statistic')"
    :model-value="picked ?? undefined"
    :items="pickItems"
    size="xs"
    class="mb-2 w-fit max-w-full shrink-0"
    aria-label="Calculation"
    @update:model-value="chosen = $event"
  />
  <USkeleton v-if="!calculations" class="w-full" :style="{ height: `${chartHeight}px` }" />
  <p v-else-if="empty" class="flex h-full min-h-40 items-center justify-center text-sm text-(--ui-text-muted)">No data in this range</p>

  <HeatmapChart
    v-else-if="(type === 'heatmap' || type === 'timeseries') && heatmap?.heatmap"
    :heatmap="heatmap.heatmap"
    :height="chartHeight"
    :fill="fill"
    :y-label="axisCalculationLabel(heatmap.alias)"
    :unit="/duration/i.test(heatmap.calculation) ? ' ms' : undefined"
  />
  <p v-else-if="type === 'heatmap'" class="flex h-40 items-center justify-center text-sm text-(--ui-text-muted)">This query has no heatmap calculation</p>
  <StackedBar
    v-else-if="type === 'stacked'"
    title=""
    :y-axis-label="shown[0] ? axisCalculationLabel(shown[0].alias) : ''"
    :series="stacked.series"
    :times="stacked.times"
    :bucket-ms="stacked.bucketMs"
    :markers="markers"
    :height="chartHeight"
    :fill="fill"
    :share-query="shareQuery"
    :share-title="shareTitle"
    :no-share="noShare"
    bare
  >
    <template v-if="picking" #lead>
      <USelect :model-value="picked ?? undefined" :items="pickItems" size="xs" class="w-fit max-w-full shrink-0" aria-label="Calculation" @update:model-value="chosen = $event" />
    </template>
  </StackedBar>
  <TimeSeriesChart v-else-if="type === 'timeseries'" :data="charts" :height="chartHeight" :fill="fill" :markers="markers" bare :share-query="shareQuery" :share-title="shareTitle" :no-share="noShare">
    <template v-if="picking" #lead>
      <USelect :model-value="picked ?? undefined" :items="pickItems" size="xs" class="w-fit max-w-full shrink-0" aria-label="Calculation" @update:model-value="chosen = $event" />
    </template>
  </TimeSeriesChart>

  <StatisticWidget v-else-if="type === 'statistic'" :calculations="shown" />

  <ul v-else-if="type === 'bar'" class="flex flex-col gap-2.5">
    <li v-for="(row, index) in topRows" :key="row.id" class="flex flex-col gap-1">
      <div class="flex items-baseline justify-between gap-3 text-xs">
        <span class="flex min-w-0 items-center gap-1.5">
          <span class="size-3 shrink-0 rounded-[3px]" :style="{ backgroundColor: color(index) }" />
          <span class="truncate text-(--ui-text)">{{ row.label || shown[0]?.alias }}</span>
        </span>
        <span class="font-mono tabular-nums text-(--ui-text-muted)">{{ formatValue(row.values[0]) }}</span>
      </div>
      <span class="h-1.5 w-full overflow-hidden rounded-full bg-(--ui-bg-accented)">
        <span class="block h-full rounded-full" :style="{ width: `${barMax > 0 ? Math.max(2, ((row.values[0] ?? 0) / barMax) * 100) : 0}%`, backgroundColor: color(index) }" />
      </span>
    </li>
  </ul>

  <div v-else class="overflow-auto">
    <table class="w-full text-sm">
      <thead>
        <tr class="border-b border-(--ui-border) text-xs text-(--ui-text-muted)">
          <th class="py-1.5 pr-3 text-left font-medium">{{ rows.some((row) => row.groups.length) ? "Group" : "" }}</th>
          <th v-for="calculation in calculations" :key="calculation.alias" class="py-1.5 pl-3 text-right font-medium">{{ calculation.alias }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id" class="border-b border-(--ui-border) last:border-0">
          <td class="max-w-48 truncate py-1.5 pr-3 text-(--ui-text)">{{ row.label }}</td>
          <td v-for="(value, index) in row.values" :key="index" class="py-1.5 pl-3 text-right font-mono tabular-nums">{{ formatValue(value) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import type { TableColumn, TableRow } from "@nuxt/ui";
import GroupRowMenu from "~/components/telemetry/results/GroupRowMenu.vue";
import { useChartPalette } from "~/composables/useChartPalette";
import { useEventFieldActions } from "~/composables/useEventFieldActions";
import { useSeriesHighlight } from "~/composables/useSeriesHighlight";
import { LIST_TABLE_UI } from "~/utils/table-rows";
import { sortHeader, type SortingState } from "~/utils/table-sort";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import { type AggregateRow, aggregateRows, formatValue, type TabularCalculation } from "~/utils/telemetry/results";

// The table under a chart: a row per group, a column per calculation, each group's swatch in the colour
// the chart drew it. Rows come in the order the chart met the groups, so row n has the chart's colour n.
// With the query behind it, on the Explorer page, each group gets a menu that filters to it or excludes it.
const props = defineProps<{ calculations: TabularCalculation[]; query?: ExplorerQuery }>();

const actions = useEventFieldActions();

const { color } = useChartPalette();
const rows = computed(() => aggregateRows(props.calculations));
const grouped = computed(() => rows.value.some((row) => row.groups.length > 0));

const columns = computed<TableColumn<AggregateRow>[]>(() => [
  grouped.value ? { id: "group", header: sortHeader("Group"), accessorFn: (row) => row.label, sortUndefined: "last" } : { id: "group", header: "" },
  ...props.calculations.map(
    (calculation, index): TableColumn<AggregateRow> => ({
      id: `c${index}`,
      header: sortHeader(calculation.alias, "right"),
      accessorFn: (row) => row.values[index],
      sortUndefined: "last",
      meta: { class: { th: "text-right", td: "text-right" } },
    }),
  ),
]);
// The table sorts its own copy of the rows; a group keeps its colour (row.index is its place in `rows`).
const sorting = ref<SortingState>([]);

// Hovering a row lights its group up on the charts above (the page shares the highlight), and hovering a
// line there marks its row here.
const highlight = useSeriesHighlight();
const onHover = (_: Event, row: TableRow<AggregateRow> | null) => {
  if (!grouped.value) return;
  highlight.value = row?.original.id ?? null;
};
const meta = computed(() => ({ class: { tr: (row: TableRow<AggregateRow>) => (grouped.value && highlight.value === row.original.id ? "bg-(--ui-bg-elevated)/70" : "") } }));
watch(
  () => props.calculations,
  () => (sorting.value = []),
);
</script>

<template>
  <UTable v-if="calculations.length" v-model:sorting="sorting" :data="rows" :columns="columns" :ui="LIST_TABLE_UI" :meta="meta" :on-hover="onHover">
    <template #group-cell="{ row }">
      <span class="flex min-w-0 items-center gap-2">
        <span class="size-3 shrink-0 rounded-[3px] transition-opacity" :class="highlight && highlight !== row.original.id && 'opacity-35'" :style="{ backgroundColor: color(row.index) }" />
        <span class="truncate">{{ row.original.label }}</span>
        <GroupRowMenu v-if="actions && query && row.original.groups.length" :label="row.original.label" :groups="row.original.groups" :query="query" :actions="actions" />
      </span>
    </template>
    <template v-for="(_, index) in calculations" :key="index" #[`c${index}-cell`]="{ row }">
      <span class="font-mono tabular-nums">{{ formatValue(row.original.values[index]) }}</span>
    </template>
  </UTable>
</template>

<script setup lang="ts">
import type { VNode } from "vue";
import NodeIcon from "~/components/service-map/NodeIcon.vue";
import Quantity from "~/components/Quantity.vue";
import type { TableColumn } from "@nuxt/ui";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import ScaleBar from "~/components/tables/ScaleBar.vue";
import ListEmptyState from "~/components/tables/ListEmptyState.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TablePagination from "~/components/tables/TablePagination.vue";
import TableToolbar from "~/components/tables/TableToolbar.vue";
import { Icon } from "~/components/ui/icon";
import { useListEmpty } from "~/composables/useListEmpty";
import { useRecordList } from "~/composables/useRecordList";
import { AlertCircleIcon, ChartLineIcon } from "~/utils/icons";
import { type Breakdown, type BreakdownResult, type BreakdownRow, formatMs, formatPercent, formatRate, type NodeType } from "~/utils/services-types";
import { LIST_TABLE_UI, TABLE_GUTTER } from "~/utils/table-rows";
import { listSorting, sortHeader } from "~/utils/table-sort";
import type { TimeRange } from "~/utils/telemetry/query";

// One service's endpoints, operations or dependencies as a list table. A row opens its details in a slideover
// (the page owns it). `compact` is the overview's top rows: no toolbar, no pages, framed by the panel around it.
const props = withDefaults(
  defineProps<{ service: string; breakdown: Breakdown; result: BreakdownResult | null; error: string | null; range: TimeRange; compact?: boolean; limit?: number }>(),
  { compact: false, limit: undefined },
);
// A row opens its details in a slideover on the page; `rows` is the list as shown, for back and forward.
const emit = defineEmits<{ open: [row: BreakdownRow, rows: BreakdownRow[]] }>();

const COLUMN_LABELS: Record<string, string> = {
  method: "Method",
  route: "Route",
  spanName: "Span name",
  targetType: "Type",
  target: "Target",
  system: "System",
  requests: "RPS",
  errorRate: "Errors",
  latency: "Latency (p90)",
};
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;
const cell = (row: BreakdownRow, column: string) => row.groups[column] ?? "–";
const EMPTY: Record<Breakdown, string> = {
  endpoints: "No server spans with an HTTP route or path in this range.",
  operations: "No spans in this range.",
  dependencies: "No outgoing client spans that name a database, queue, RPC service or host in this range.",
};

const groupColumns = computed(() => props.result?.groupKeys.map((group) => group.column) ?? []);
const linkColumn = computed(() => breakdownNameColumn(groupColumns.value));
const source = computed(() => {
  const rows = props.result?.rows ?? null;
  return rows && props.limit ? rows.slice(0, props.limit) : rows;
});

const { query, sort, customSort, setSort, page, perPage, totalPages, rows, allRows, filteredRows, loading } = useRecordList<BreakdownRow, never>({
  rows: () => (props.error ? [] : source.value),
  filterKeys: [],
  url: false,
  defaultSort: { key: "requests", direction: "desc" },
  getId: (row) => groupColumns.value.map((column) => row.groups[column] ?? "").join("\u0000"),
  searchFields: (row) => groupColumns.value.map((column) => row.groups[column]),
  sortValue: (row, key) => {
    if (key === "requests") return row.perMinute;
    if (key === "errorRate") return row.errorRate;
    if (key === "latency") return row.p90;
    return row.groups[key];
  },
});
// The overview's top rows come sorted by the API; it shows them all, in that order, until a header sorts them.
const shown = computed(() => (props.compact ? (customSort.value ? filteredRows.value : allRows.value) : rows.value));

const filtersOn = ref(false);
const empty = useListEmpty({
  allRows,
  rows: shown,
  loading,
  query,
  filtersOn,
  none: { title: "Nothing in this range", description: EMPTY[props.breakdown] },
});

const stop = (event: Event) => event.stopPropagation();
const slowestP90 = computed(() => Math.max(0, ...filteredRows.value.map((row) => row.p90 ?? 0)));
const fastestP90 = computed(() => Math.min(...filteredRows.value.flatMap((row) => (row.p90 == null ? [] : [row.p90]))));
const numberCell = (text: string, tone = "") => h("div", { class: `text-right font-mono tabular-nums ${tone}` }, [h(Quantity, { text })]);
const open = (row: BreakdownRow) => emit("open", row, shown.value);
const selectRow = (_event: Event, row: { original: BreakdownRow }) => open(row.original);
const errorTone = (rate: number) => (rate > 0.05 ? "text-(--ui-error)" : rate > 0.01 ? "text-(--ui-warning)" : "");

// A dependency's target leads with its product logo (Postgres, Kafka, Stripe…) or its type's icon.
const NODE_TYPES = new Set(["database", "http", "queue", "rpc"]);
function withMark(row: BreakdownRow, content: VNode) {
  const type = row.groups.targetType;
  if (props.breakdown !== "dependencies" || !type || !NODE_TYPES.has(type)) return content;
  return h("div", { class: "flex min-w-0 items-center gap-2" }, [
    h(NodeIcon, { type: type as NodeType, name: row.groups.target ?? "", system: row.groups.system ?? null }),
    content,
  ]);
}

const columns = computed<TableColumn<BreakdownRow>[]>(() => [
  ...groupColumns.value.map(
    (column, index): TableColumn<BreakdownRow> => ({
      id: column,
      header: sortHeader(columnLabel(column)),
      enableHiding: index > 0,
      meta: { class: { td: "max-w-[32rem]" } },
      // The column that names the row (a dependency's target, else the first); the whole row opens it.
      cell: ({ row }) =>
        column === linkColumn.value
          ? withMark(
              row.original,
              h(
                "button",
                {
                  type: "button",
                  class: "block max-w-full truncate text-left font-mono text-xs text-(--ui-text-highlighted) hover:underline",
                  title: cell(row.original, column),
                  onClick: (event: Event) => {
                    stop(event);
                    open(row.original);
                  },
                },
                h(HighlightedText, { text: cell(row.original, column), query: query.value }),
              ),
            )
          : h(
              "div",
              { class: "truncate font-mono text-xs text-(--ui-text-muted)", title: cell(row.original, column) },
              h(HighlightedText, { text: cell(row.original, column), query: query.value }),
            ),
    }),
  ),
  { id: "requests", header: sortHeader("RPS", "right"), cell: ({ row }) => numberCell(formatRate(row.original.perMinute)) },
  {
    id: "errorRate",
    header: sortHeader("Errors", "right"),
    cell: ({ row }) => numberCell(formatPercent(row.original.errorRate), errorTone(row.original.errorRate)),
  },
  // The bar measures each p90 against the slowest row, so high and low read at a glance.
  {
    id: "latency",
    header: sortHeader("Latency (p90)", "right"),
    cell: ({ row }) =>
      h("div", { class: "text-right" }, [
        h(
          ScaleBar,
          {
            value: row.original.p90,
            max: slowestP90.value,
            min: fastestP90.value,
            title: `p50 ${formatMs(row.original.p50)} · p90 ${formatMs(row.original.p90)} · p99 ${formatMs(row.original.p99)}\nSlowest p90 here: ${formatMs(slowestP90.value)}`,
          },
          () => h("span", { class: "font-mono tabular-nums" }, [h(Quantity, { text: formatMs(row.original.p90) })]),
        ),
      ]),
  },
]);
const sortOptions = computed(() => [...groupColumns.value, "requests", "errorRate", "latency"].map((key) => ({ key, label: columnLabel(key) })));
const sorting = listSorting({ sort, customSort, setSort });
const columnVisibility = ref<Record<string, boolean>>({});
const table = useTemplateRef("table");
// Inside a panel the panel's own lines frame the table.
const ROW_UI = { ...LIST_TABLE_UI, tr: LIST_TABLE_UI.tr.replace("data-[selectable=true]:cursor-default", "data-[selectable=true]:cursor-pointer") };
const tableUi = computed(() => (props.compact ? { ...ROW_UI, root: "relative overflow-auto" } : ROW_UI));
</script>

<template>
  <div class="flex min-w-0 flex-col">
    <div v-if="error" class="flex items-center gap-2 bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6" :class="!compact && 'border-y border-(--ui-border)'">
      <Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ error }}
    </div>
    <template v-else>
      <ListHeader v-if="!compact">
        <TableToolbar
          v-model:query="query"
          :search-label="`Search ${breakdown}`"
          :sort-options="sortOptions"
          :sort="sort"
          :custom-sort="customSort"
          :columns="table?.tableApi"
          :column-label="columnLabel"
          @sort="setSort"
        >
          <template #start>
            <span class="pl-2.5 text-xs text-(--ui-text-muted)">
              <template v-if="result"><span class="font-mono tabular-nums">{{ filteredRows.length }}</span> {{ filteredRows.length === 1 ? "row" : "rows" }}</template>
            </span>
          </template>
        </TableToolbar>
      </ListHeader>

      <!-- A class, not v-show: UTable does not pass v-show to its root. -->
      <UTable ref="table" :class="{ hidden: !!empty }" v-model:column-visibility="columnVisibility" v-model:sorting="sorting" :sorting-options="{ manualSorting: true }" :data="shown" :columns="columns" :ui="tableUi" :loading="loading" @select="selectRow">
        <template #empty>
          <div class="flex flex-col gap-3 py-2">
            <USkeleton v-for="n in compact ? 4 : 6" :key="n" class="h-5 w-full" />
          </div>
        </template>
      </UTable>

      <ListEmptyState
        v-if="empty"
        :empty="empty"
        :count="0"
        :query="query"
        one="row"
        many="rows"
        :icon="ChartLineIcon"
        :class="!compact && 'border-y border-(--ui-border)'"
        @clear-search="query = ''"
      />
      <TablePagination
        v-if="!compact && !empty"
        v-model:page="page"
        v-model:per-page="perPage"
        :total-pages="totalPages"
        :total="filteredRows.length"
        one="row"
        many="rows"
        :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]"
      />
    </template>
  </div>
</template>

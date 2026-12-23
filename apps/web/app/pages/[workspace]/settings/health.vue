<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import type { TableColumn } from "@nuxt/ui";
import type { Ref } from "vue";
import ListEmptyState from "~/components/tables/ListEmptyState.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TablePagination from "~/components/tables/TablePagination.vue";
import TableToolbar, { type TablePreset } from "~/components/tables/TableToolbar.vue";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import StackedBar from "~/components/charts/StackedBar.vue";
import { useTokens } from "~/composables/tokens/useTokens";
import { useApi } from "~/composables/useApi";
import { useListEmpty } from "~/composables/useListEmpty";
import { useMarkers } from "~/composables/useMarkers";
import { useRecordList } from "~/composables/useRecordList";
import { getApiError, INGESTION_WINDOWS, type IngestionStats, type IngestionWindow } from "~/utils/api-types";
import { AlertCircleIcon, Clock01Icon, DatabaseIcon, KeyIcon, RefreshCwIcon, TriangleAlertIcon, XIcon } from "~/utils/icons";
import { ingestionChoiceFor, rangeForIngestion } from "~/utils/global-timeframe";
import { LIST_TABLE_UI, TABLE_GUTTER } from "~/utils/table-rows";
import { listSorting, sortHeader } from "~/utils/table-sort";
import { bucketLabel, formatTimestamp } from "~/utils/telemetry/results";

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Health · Loglane" });

const api = useApi();
const { tokens, list: listTokens } = useTokens("ingest");
// The page opens on the range picked last on any page (in whole days, or as a span), and a range picked here
// becomes that range. Only the user's own picks move it: opening the page on "1d" for a "1h" range leaves it at 1h.
const globalTimeframe = useGlobalTimeframe();
const initial = globalTimeframe.range.value ? ingestionChoiceFor(globalTimeframe.range.value) : null;
const window = ref<IngestionWindow>(initial?.window ?? "1d");
// A span dragged on a chart replaces the preset window until it is cleared or another preset is picked.
const custom = ref<{ from: number; to: number } | null>(initial?.custom ?? null);
const MINUTE_MS = 60_000;
const MAX_CUSTOM_MS = 90 * 86_400_000;
provideChartZoom((from, to) => {
  const end = Math.max(to, from + MINUTE_MS);
  custom.value = { from: Math.max(from, end - MAX_CUSTOM_MS), to: end };
  globalTimeframe.set(rangeForIngestion(window.value, custom.value));
});
const tab = computed({
  get: () => (custom.value ? "" : window.value),
  set: (value: string) => {
    custom.value = null;
    window.value = value as IngestionWindow;
    globalTimeframe.set(rangeForIngestion(window.value, null));
  },
});
const stats = ref<IngestionStats | null>(null);
const error = ref<string | null>(null);
const loading = ref(false);
const table = ref<"tokens" | "datasets" | "errors">("tokens");

let sequence = 0;
async function load() {
  const run = ++sequence;
  loading.value = true;
  try {
    const result = await api.ingestion(custom.value ?? window.value);
    if (run !== sequence) return;
    stats.value = result;
    error.value = null;
  } catch (err) {
    if (run !== sequence) return;
    error.value = getApiError("Loglane could not read the ingestion metrics.", err).message;
  } finally {
    if (run === sequence) loading.value = false;
  }
}

watch([window, custom], () => {
  stats.value = null;
  void load();
});
onMounted(() => {
  void load();
  void listTokens();
});

const count = (value: number): string => Math.round(value).toLocaleString("en-US");
const compact = (value: number): string => value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });
const shareOf = (part: number, whole: number): string => (whole === 0 ? "–" : `${((part / whole) * 100).toFixed(part / whole < 0.1 ? 1 : 0)}%`);

const tiles = computed(() => {
  const current = stats.value;
  if (!current) return [];
  const { totals } = current;
  const rejected = totals.invalidToken + totals.invalidDataset + totals.rateLimited;
  return [
    { label: "Events stored", value: compact(totals.ingested), detail: count(totals.ingested), help: "Events the receptors wrote to the telemetry lake in the window" },
    { label: "Requests", value: compact(totals.requests), detail: "Before the token and dataset checks", help: "Requests that reached a receptor in the window" },
    {
      label: "Dropped",
      value: compact(totals.dropped),
      detail: `${shareOf(totals.dropped, totals.ingested + totals.dropped)} of accepted events`,
      help: "Events with a timestamp too far from the time they arrived",
    },
    { label: "Failed events", value: compact(totals.failed), detail: "Could not be written", help: "Events in a batch that the receptor could not write" },
    {
      label: "Rejected requests",
      value: compact(rejected),
      detail: `${count(totals.invalidToken)} invalid token, ${count(totals.invalidDataset)} invalid dataset, ${count(totals.rateLimited)} rate limited`,
      help: "Requests refused before ingestion: an unknown token or dataset, or the rate limit",
    },
  ];
});

const bucketTimes = computed(() => (stats.value?.series ?? []).map((point) => Date.parse(point.time)));
// The markers of the window the bars cover, drawn over them.
const { markers } = useMarkers(() => {
  const first = bucketTimes.value[0];
  const last = bucketTimes.value.at(-1);
  return stats.value && first !== undefined && last !== undefined ? { from: first, to: last + stats.value.grainMs } : null;
});
const spanMs = computed(() => (stats.value ? stats.value.grainMs * stats.value.series.length : 0));
const series = computed(() => {
  const points = stats.value?.series ?? [];
  const label = (time: string) => bucketLabel(time, spanMs.value);
  return [
    { name: "Stored", data: points.map((point) => ({ x: label(point.time), y: point.ingested })) },
    { name: "Dropped", data: points.map((point) => ({ x: label(point.time), y: point.dropped })) },
    { name: "Failed", data: points.map((point) => ({ x: label(point.time), y: point.failed })) },
  ];
});
const rejections = computed(() => {
  const points = stats.value?.series ?? [];
  const label = (time: string) => bucketLabel(time, spanMs.value);
  return [
    { name: "Invalid token", data: points.map((point) => ({ x: label(point.time), y: point.invalidToken })) },
    { name: "Invalid dataset", data: points.map((point) => ({ x: label(point.time), y: point.invalidDataset })) },
    { name: "Rate limited", data: points.map((point) => ({ x: label(point.time), y: point.rateLimited })) },
  ];
});

// The metrics carry token ids; the names come from the token list. A revoked token keeps its id.
const tokenNames = computed(() => new Map(tokens.value.map((token) => [token.id, token])));
const errorRows = computed(() => (stats.value?.receptors ?? []).filter((row) => row.event !== "dropped" || row.message));
const EVENT_LABELS: Record<string, string> = {
  error: "Write error",
  invalidToken: "Invalid token",
  invalidDataset: "Invalid dataset",
  rateLimited: "Rate limited",
  dropped: "Dropped",
};

// ---------- the tables: one list each, switched by the toolbar's tabs ----------

type TokenRow = IngestionStats["tokens"][number];
type DatasetRow = IngestionStats["datasets"][number];
type ErrorRow = IngestionStats["receptors"][number];
const tokenName = (row: TokenRow) => tokenNames.value.get(row.tokenId)?.name ?? "Revoked token";
const errorId = (row: ErrorRow) => `${row.receptor}:${row.event}:${row.message}`;

const tokenList = useRecordList<TokenRow, never>({
  rows: () => stats.value?.tokens ?? null,
  filterKeys: [],
  url: false,
  getId: (row) => row.tokenId,
  defaultSort: { key: "ingested", direction: "desc" },
  searchFields: (row) => [tokenName(row), row.tokenId, tokenNames.value.get(row.tokenId)?.hint],
  sortValue: (row, key) => (key === "name" ? tokenName(row) : key === "dropped" ? row.dropped : key === "failed" ? row.failed : key === "lastSeen" ? row.lastSeen : row.ingested),
});
const datasetList = useRecordList<DatasetRow, never>({
  rows: () => stats.value?.datasets ?? null,
  filterKeys: [],
  url: false,
  getId: (row) => row.dataset,
  defaultSort: { key: "ingested", direction: "desc" },
  searchFields: (row) => [row.dataset],
  sortValue: (row, key) => (key === "name" ? row.dataset : key === "lastSeen" ? row.lastSeen : row.ingested),
});
const errorList = useRecordList<ErrorRow, never>({
  rows: () => (stats.value ? errorRows.value : null),
  filterKeys: [],
  url: false,
  getId: errorId,
  defaultSort: { key: "events", direction: "desc" },
  searchFields: (row) => [EVENT_LABELS[row.event] ?? row.event, row.message, row.receptor],
  sortValue: (row, key) => {
    if (key === "kind") return EVENT_LABELS[row.event] ?? row.event;
    if (key === "message") return row.message;
    if (key === "receptor") return row.receptor;
    if (key === "requests") return row.requests;
    return row.events;
  },
});
const lists = { tokens: tokenList, datasets: datasetList, errors: errorList };
const list = computed(() => lists[table.value]);
// The search box follows the open table; each keeps its own text.
const search = computed({ get: () => list.value.query.value, set: (value: string) => (list.value.query.value = value) });

const presets: TablePreset[] = [
  { id: "tokens", label: "Tokens", icon: KeyIcon, description: "One row per ingest token that sent events in the window." },
  { id: "datasets", label: "Datasets", icon: DatabaseIcon, description: "One row per dataset that stored events in the window." },
  { id: "errors", label: "Errors", icon: TriangleAlertIcon, description: "The requests and events the receptors refused or could not write." },
];
const presetCount = (id: string) => (stats.value ? lists[id as keyof typeof lists].allRows.value.length : null);
const SORTS: Record<string, Array<{ key: string; label: string }>> = {
  tokens: [
    { key: "name", label: "Token" },
    { key: "ingested", label: "Stored" },
    { key: "dropped", label: "Dropped" },
    { key: "failed", label: "Failed" },
    { key: "lastSeen", label: "Last seen" },
  ],
  datasets: [
    { key: "name", label: "Dataset" },
    { key: "ingested", label: "Stored" },
    { key: "lastSeen", label: "Last seen" },
  ],
  errors: [
    { key: "kind", label: "Kind" },
    { key: "message", label: "Message" },
    { key: "receptor", label: "Receptor" },
    { key: "requests", label: "Requests" },
    { key: "events", label: "Events" },
  ],
};
const NONE_COPY = {
  tokens: { title: "No token sent events", description: "No ingest token sent events in this window." },
  datasets: { title: "No dataset stored events", description: "No dataset stored events in this window." },
  errors: { title: "No errors or rejections", description: "The receptors refused or lost nothing in this window." },
};
const noFilters = ref(false);
const empties = {
  tokens: useListEmpty({ ...pick(tokenList), filtersOn: noFilters, none: NONE_COPY.tokens }),
  datasets: useListEmpty({ ...pick(datasetList), filtersOn: noFilters, none: NONE_COPY.datasets }),
  errors: useListEmpty({ ...pick(errorList), filtersOn: noFilters, none: NONE_COPY.errors }),
};
function pick(source: { allRows: Ref<readonly unknown[]>; rows: Ref<readonly unknown[]>; loading: Ref<boolean>; query: Ref<string> }) {
  return { allRows: source.allRows, rows: source.rows, loading: source.loading, query: source.query };
}
const empty = computed(() => empties[table.value].value);

const num = (value: number) => h("div", { class: "text-right font-mono tabular-nums" }, count(value));
const seen = (value: number | null) =>
  h("div", { class: "text-right text-(--ui-text-muted)" }, value ? h(Timestamp, { date: value, format: "relative", action: "Last seen" }) : "–");

const tokenColumns: TableColumn<TokenRow>[] = [
  {
    id: "name",
    header: sortHeader("Token"),
    cell: ({ row }) => {
      const token = tokenNames.value.get(row.original.tokenId);
      return h("div", { class: "flex min-w-0 items-baseline gap-2" }, [
        h(HighlightedText, { text: tokenName(row.original), query: tokenList.query.value, class: token ? "font-medium text-(--ui-text-highlighted)" : "text-(--ui-text-muted)" }),
        h("code", { class: "font-mono text-xs text-(--ui-text-dimmed)" }, token?.hint ?? row.original.tokenId),
      ]);
    },
  },
  { id: "ingested", header: sortHeader("Stored", "right"), cell: ({ row }) => num(row.original.ingested) },
  { id: "dropped", header: sortHeader("Dropped", "right"), cell: ({ row }) => num(row.original.dropped) },
  { id: "failed", header: sortHeader("Failed", "right"), cell: ({ row }) => num(row.original.failed) },
  { id: "lastSeen", header: sortHeader("Last seen", "right"), cell: ({ row }) => seen(row.original.lastSeen) },
];
const datasetColumns: TableColumn<DatasetRow>[] = [
  {
    id: "name",
    header: sortHeader("Dataset"),
    cell: ({ row }) => h(HighlightedText, { text: row.original.dataset, query: datasetList.query.value, class: "font-mono text-xs text-(--ui-text-highlighted)" }),
  },
  { id: "ingested", header: sortHeader("Stored", "right"), cell: ({ row }) => num(row.original.ingested) },
  { id: "lastSeen", header: sortHeader("Last seen", "right"), cell: ({ row }) => seen(row.original.lastSeen) },
];
const errorColumns: TableColumn<ErrorRow>[] = [
  { id: "kind", header: sortHeader("Kind"), cell: ({ row }) => h("span", { class: "text-(--ui-text-highlighted)" }, EVENT_LABELS[row.original.event] ?? row.original.event) },
  {
    id: "message",
    header: sortHeader("Message"),
    meta: { class: { td: "max-w-[36rem] whitespace-normal" } },
    cell: ({ row }) =>
      row.original.message
        ? h(HighlightedText, { text: row.original.message, query: errorList.query.value, class: "text-xs" })
        : h("span", { class: "text-(--ui-text-dimmed)" }, "–"),
  },
  { id: "receptor", header: sortHeader("Receptor"), cell: ({ row }) => h("span", { class: "font-mono text-xs text-(--ui-text-muted)" }, row.original.receptor) },
  { id: "requests", header: sortHeader("Requests", "right"), cell: ({ row }) => num(row.original.requests) },
  { id: "events", header: sortHeader("Events", "right"), cell: ({ row }) => num(row.original.events) },
];
const tokenSorting = listSorting(tokenList);
const datasetSorting = listSorting(datasetList);
const errorSorting = listSorting(errorList);
const ONE: Record<string, [string, string]> = { tokens: ["token", "tokens"], datasets: ["dataset", "datasets"], errors: ["row", "rows"] };
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Health" description="What ingest received, stored, lost and rejected, per token and dataset." bordered>
      <template #actions>
        <UTooltip text="Refresh">
          <Button variant="ghost" size="icon-sm" aria-label="Refresh" :loading="loading" @click="load"><Icon :icon="RefreshCwIcon" /></Button>
        </UTooltip>
        <Button v-if="custom" variant="secondary" size="sm" title="Back to the preset window" @click="custom = null">
          <span class="font-mono tabular-nums">{{ formatTimestamp(custom.from) }} – {{ formatTimestamp(custom.to) }}</span><Icon :icon="XIcon" />
        </Button>
        <Tabs v-model="tab">
          <TabsList>
            <TabsTrigger v-for="option in INGESTION_WINDOWS" :key="option" :value="option"><Icon :icon="Clock01Icon" />{{ option }}</TabsTrigger>
          </TabsList>
        </Tabs>
      </template>
    </PageHeader>

    <div v-if="error" class="flex items-center gap-2 border-b border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">
      <Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ stats ? "The refresh did not load. Showing the last good figures." : "" }} {{ error }}
    </div>

    <PanelGrid grid-class="grid-cols-2 lg:grid-cols-5">
      <template v-if="stats">
        <UTooltip v-for="tile in tiles" :key="tile.label" :text="tile.help">
          <div class="flex min-w-0 flex-col gap-1 px-3 py-4 sm:px-6">
            <span class="text-xs text-(--ui-text-muted)">{{ tile.label }}</span>
            <Quantity class="font-mono text-2xl font-semibold tracking-tight text-(--ui-text-highlighted)" :text="tile.value" />
            <span class="truncate text-xs text-(--ui-text-dimmed)">{{ tile.detail }}</span>
          </div>
        </UTooltip>
      </template>
      <template v-else-if="!error">
        <div v-for="i in 5" :key="i" class="flex flex-col gap-2 px-3 py-4 sm:px-6"><USkeleton class="h-3 w-20" /><USkeleton class="h-7 w-16" /><USkeleton class="h-3 w-28" /></div>
      </template>
    </PanelGrid>

    <PanelGrid :cols="2">
      <template v-if="stats">
        <div class="min-w-0 px-3 py-4 sm:px-6">
          <StackedBar bare title="Events" y-axis-label="Events" :times="bucketTimes" :bucket-ms="stats.grainMs" :markers="markers" :series="series" :colors="['var(--ui-success)', 'var(--ui-warning)', 'var(--ui-error)']" :height="220" />
        </div>
        <div class="min-w-0 px-3 py-4 sm:px-6">
          <StackedBar bare title="Rejected requests" y-axis-label="Requests" :times="bucketTimes" :bucket-ms="stats.grainMs" :markers="markers" :series="rejections" :height="220" />
        </div>
      </template>
      <template v-else-if="!error">
        <div v-for="i in 2" :key="i" class="px-3 py-4 sm:px-6"><USkeleton class="h-[268px] w-full" /></div>
      </template>
    </PanelGrid>

    <section class="mt-6 flex flex-col" aria-label="Breakdown">
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          :search-label="`Search ${table}`"
          :presets="presets"
          :active-preset="table"
          :preset-count="presetCount"
          :sort-options="SORTS[table]"
          :sort="list.sort.value"
          :custom-sort="list.customSort.value"
          @preset="(id: string) => (table = id as typeof table)"
          @sort="list.setSort"
        />
      </ListHeader>
      <!-- One table per tab; the classes, not v-show, hide them (UTable does not pass v-show to its root). -->
      <UTable v-if="table === 'tokens'" :class="{ hidden: !!empty }" :data="tokenList.rows.value" :columns="tokenColumns" :get-row-id="(row: TokenRow) => row.tokenId" :ui="LIST_TABLE_UI" :loading="tokenList.loading.value" v-model:sorting="tokenSorting" :sorting-options="{ manualSorting: true }">
        <template #empty><div class="flex flex-col gap-3 py-2"><USkeleton v-for="n in 4" :key="n" class="h-5 w-full" /></div></template>
      </UTable>
      <UTable v-else-if="table === 'datasets'" :class="{ hidden: !!empty }" :data="datasetList.rows.value" :columns="datasetColumns" :get-row-id="(row: DatasetRow) => row.dataset" :ui="LIST_TABLE_UI" :loading="datasetList.loading.value" v-model:sorting="datasetSorting" :sorting-options="{ manualSorting: true }">
        <template #empty><div class="flex flex-col gap-3 py-2"><USkeleton v-for="n in 4" :key="n" class="h-5 w-full" /></div></template>
      </UTable>
      <UTable v-else :class="{ hidden: !!empty }" :data="errorList.rows.value" :columns="errorColumns" :get-row-id="errorId" :ui="LIST_TABLE_UI" :loading="errorList.loading.value" v-model:sorting="errorSorting" :sorting-options="{ manualSorting: true }">
        <template #empty><div class="flex flex-col gap-3 py-2"><USkeleton v-for="n in 4" :key="n" class="h-5 w-full" /></div></template>
      </UTable>
      <ListEmptyState
        v-if="empty"
        :empty="empty"
        :count="0"
        :query="search"
        :one="ONE[table]![0]"
        :many="ONE[table]![1]"
        :icon="presets.find((preset) => preset.id === table)?.icon"
        class="border-y border-(--ui-border)"
        @clear-search="search = ''"
      />
      <TablePagination
        v-if="!empty"
        v-model:page="list.page.value"
        v-model:per-page="list.perPage.value"
        :total-pages="list.totalPages.value"
        :total="list.filteredRows.value.length"
        :one="ONE[table]![0]"
        :many="ONE[table]![1]"
        :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]"
      />
    </section>
  </div>
</template>

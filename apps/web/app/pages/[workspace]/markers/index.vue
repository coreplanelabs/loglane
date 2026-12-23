<script setup lang="ts">
import type { TableColumn, TableRow } from "@nuxt/ui";
import { useLocalStorage } from "@vueuse/core";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import MarkerCiModal from "~/components/markers/MarkerCiModal.vue";
import MarkerModal from "~/components/markers/MarkerModal.vue";
import MarkerType from "~/components/markers/MarkerType.vue";
import BulkActionBar from "~/components/tables/BulkActionBar.vue";
import BulkDeleteModal from "~/components/tables/BulkDeleteModal.vue";
import FilterBar from "~/components/tables/FilterBar.vue";
import HiddenByFilters from "~/components/tables/HiddenByFilters.vue";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import ListEmptyState from "~/components/tables/ListEmptyState.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TablePagination from "~/components/tables/TablePagination.vue";
import TableToolbar from "~/components/tables/TableToolbar.vue";
import TimeframePicker from "~/components/telemetry/TimeframePicker.vue";
import StatusText from "~/components/StatusText.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { Icon, IconGlyph } from "~/components/ui/icon";
import { useMarkersApi } from "~/composables/api/markers";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { invalidateMarkers, markersGeneration } from "~/composables/useMarkers";
import { useRecordList } from "~/composables/useRecordList";
import { useSettings } from "~/composables/useSettings";
import { getApiError } from "~/utils/api-types";
import {
  AlertCircleIcon,
  ChartLineIcon,
  ExternalLinkIcon,
  PinIcon,
  PencilIcon,
  PlusIcon,
  ServerIcon,
  TagIcon,
  TrashIcon,
  UserIcon,
  CircleCheckIcon,
  GlobeIcon,
  WorkflowIcon,
  TerminalIcon,
} from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter, valuesInRows } from "~/utils/list-filters";
import { exploreAroundMarker, MARKER_TYPE_LABELS, type Marker, type MarkerInput, markerStatusLabel, markerStatusMeta, markerTypeLabel } from "~/utils/markers-types";
import { selectionColumn } from "~/utils/table-selection";
import { listSorting, sortHeader } from "~/utils/table-sort";
import { LIST_TABLE_UI, ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON, ROW_NAME_LINK, rowLinkOptions, TABLE_GUTTER } from "~/utils/table-rows";
import { resolveTimeframe, type TimeRange } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Markers · Loglane" });

const api = useMarkersApi();
const route = useRoute();
const toast = useToast();
const { settings, load: loadSettings } = useSettings();

// The range lives in the URL (last, or from and to) next to the list's own keys, so a link opens the same list.
const DEFAULT_MARKERS_RANGE: TimeRange = { kind: "relative", ms: 7 * 86_400_000 };
const { range, applyRange } = usePageTimeRange({ fallback: DEFAULT_MARKERS_RANGE, maxDays: () => settings.value?.maxQueryDays, resetKeys: ["page"] });

// Every marker of the range, loaded whole; the search, filters and sort run here.
const markers = ref<Marker[] | null>(null);
const failed = ref<string | null>(null);
const reloading = ref(false);
let loadId = 0;

async function load() {
  const id = ++loadId;
  reloading.value = true;
  try {
    const { from, to } = resolveTimeframe(range.value, Date.now());
    const result = await api.list({ from, to, limit: 1000 });
    if (id !== loadId) return;
    markers.value = result;
    failed.value = null;
  } catch (error) {
    if (id !== loadId) return;
    failed.value = getApiError("Loglane could not load the markers.", error).message;
    if (markers.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    if (id === loadId) reloading.value = false;
  }
}
watch(range, () => void load(), { deep: true });
// A marker created, edited or deleted (here or in the panel) changes the list.
watch(markersGeneration, () => void load());
onMounted(() => {
  void loadSettings();
  void load();
});

// A marker for every service, and one with no type, still get a value the filters can name.
const ALL_SERVICES = "*";
const NO_TYPE = "none";
const serviceOf = (marker: Marker) => marker.service ?? ALL_SERVICES;
const typeOf = (marker: Marker) => marker.type ?? NO_TYPE;
// createdBy is a user id (markers from before workspaces may say "ui"): the workspace's members name it.
const { label: personLabel, load: loadMembers } = useMembers();
onMounted(() => void loadMembers().catch(() => null));
const creatorOf = (marker: Marker) => (marker.createdBy === "ui" ? "Console" : personLabel(marker.createdBy));
// The release fields are often unset (a marker added by hand); "none" lets a filter pick those.
const NONE = "none";
const environmentOf = (marker: Marker) => marker.environment ?? NONE;
const statusOf = (marker: Marker) => marker.status ?? NONE;
const sourceOf = (marker: Marker) => marker.source ?? NONE;

const FILTER_KEYS = ["type", "service", "environment", "status", "source", "creator"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const matchesMarker = (marker: Marker, { type, service, environment, status, source, creator }: ListFilters<FilterKey>) =>
  (!type || matchesListFilter(typeOf(marker), type)) &&
  (!service || matchesListFilter(serviceOf(marker), service)) &&
  (!environment || matchesListFilter(environmentOf(marker), environment)) &&
  (!status || matchesListFilter(statusOf(marker), status)) &&
  (!source || matchesListFilter(sourceOf(marker), source)) &&
  (!creator || matchesListFilter(creatorOf(marker), creator));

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
  rowSelection,
  selectedRows,
  clearSelection,
} = useRecordList<Marker, FilterKey>({
  rows: markers,
  filterKeys: FILTER_KEYS,
  defaultSort: { key: "time", direction: "desc" },
  matches: matchesMarker,
  searchFields: (marker) => [marker.name, marker.description, marker.release, marker.commit],
  sortValue: (marker, key) => {
    if (key === "name") return marker.name;
    if (key === "type") return markerTypeLabel(marker.type);
    if (key === "service") return marker.service;
    if (key === "creator") return creatorOf(marker);
    if (key === "environment") return marker.environment;
    if (key === "status") return marker.status ? markerStatusLabel(marker.status) : null;
    if (key === "source") return marker.source;
    return marker.startTime;
  },
});

const filterProperties = computed<ListFilterProperty[]>(() => {
  const all = allRows.value;
  return [
    {
      key: "type",
      label: "Type",
      icon: TagIcon,
      plural: "types",
      options: valuesInRows(all, typeOf, filters.value.type).map((value) => ({ value, label: value === NO_TYPE ? "No type" : (MARKER_TYPE_LABELS[value] ?? value) })),
    },
    {
      key: "service",
      label: "Service",
      icon: ServerIcon,
      plural: "services",
      options: valuesInRows(all, serviceOf, filters.value.service).map((value) => ({ value, label: value === ALL_SERVICES ? "All services" : value })),
    },
    {
      key: "environment",
      label: "Environment",
      icon: GlobeIcon,
      plural: "environments",
      options: valuesInRows(all, environmentOf, filters.value.environment).map((value) => ({ value, label: value === NONE ? "No environment" : value })),
    },
    {
      key: "status",
      label: "Status",
      icon: CircleCheckIcon,
      plural: "statuses",
      options: valuesInRows(all, statusOf, filters.value.status).map((value) => ({ value, label: value === NONE ? "No status" : markerStatusLabel(value) })),
    },
    {
      key: "source",
      label: "Source",
      icon: WorkflowIcon,
      plural: "sources",
      options: valuesInRows(all, sourceOf, filters.value.source).map((value) => ({ value, label: value === NONE ? "No source" : value })),
    },
    {
      key: "creator",
      label: "Created by",
      icon: UserIcon,
      plural: "creators",
      options: valuesInRows(all, creatorOf, filters.value.creator).map((value) => ({ value, label: value })),
    },
  ];
});
const { filtersOn, counts: filterCounts, hiddenCount } = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesMarker });
function clearFilters() {
  setFilters({});
}

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: { title: "No markers in this range", description: "Create one by hand, or send one from CI after each deploy (see below). Pick a longer range to see older markers." },
});

// ---------- create, edit, delete ----------

const ciOpen = ref(false);
const editorOpen = ref(false);
const editing = ref<Marker | null>(null);
const saving = ref(false);
const deleting = ref<Marker | null>(null);
const deleteOpen = ref(false);
const removing = ref(false);

function openCreate() {
  editing.value = null;
  editorOpen.value = true;
}
function openEdit(marker: Marker) {
  editing.value = marker;
  editorOpen.value = true;
}
function askDelete(marker: Marker) {
  deleting.value = marker;
  deleteOpen.value = true;
}

async function save(input: MarkerInput) {
  saving.value = true;
  try {
    if (editing.value) await api.update(editing.value.id, { ...input, version: editing.value.version });
    else await api.create(input);
    editorOpen.value = false;
    invalidateMarkers();
    toast.add({ title: editing.value ? "Saved the marker" : "Created the marker" });
  } catch (error) {
    toast.add({ title: getApiError("The marker was not saved.", error).message, color: "error" });
  } finally {
    saving.value = false;
  }
}

async function remove() {
  if (!deleting.value) return;
  removing.value = true;
  try {
    await api.remove(deleting.value.id);
    deleteOpen.value = false;
    invalidateMarkers();
    toast.add({ title: "Deleted the marker" });
  } catch (error) {
    toast.add({ title: getApiError("The marker was not deleted.", error).message, color: "error" });
  } finally {
    removing.value = false;
  }
}

const bulkOpen = ref(false);
const bulkDeleting = ref(false);
async function bulkDelete() {
  const targets = selectedRows.value;
  if (!targets.length) return;
  bulkDeleting.value = true;
  try {
    const results = await Promise.allSettled(targets.map((marker) => api.remove(marker.id)));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    toast.add({
      title: failedCount ? `Deleted ${done} of ${targets.length} markers` : `Deleted ${done} ${done === 1 ? "marker" : "markers"}`,
      description: failedCount ? `${failedCount} could not be deleted.` : undefined,
      color: failedCount ? "warning" : undefined,
    });
    clearSelection();
    bulkOpen.value = false;
    invalidateMarkers();
  } finally {
    bulkDeleting.value = false;
  }
}

// ---------- opening a marker ----------

// A row opens its marker's page; a modified click (new tab, new window) opens it there, as the name's link does.
// The slideover is for markers clicked on charts, which keep the page underneath.
const fullPage = (marker: Marker) => wp(`/markers/${encodeURIComponent(marker.id)}`);
function openRow(event: Event, row: TableRow<Marker>) {
  void navigateTo(fullPage(row.original), rowLinkOptions(event) ?? undefined);
}
// The name is a link to the page: it navigates itself, without the row's handler running too.
const openFromName = (event: MouseEvent) => event.stopPropagation();

const rowItems = (marker: Marker) => [
  [
    { label: "Explorer around it", icon: ChartLineIcon, onSelect: () => void navigateTo(wp(exploreAroundMarker(marker))) },
    ...(marker.url ? [{ label: "Open link", icon: ExternalLinkIcon, onSelect: () => void window.open(marker.url ?? "", "_blank", "noopener") }] : []),
  ],
  [
    { label: "Edit…", icon: PencilIcon, onSelect: () => openEdit(marker) },
    { label: "Delete…", icon: TrashIcon, color: "error" as const, onSelect: () => askDelete(marker) },
  ],
];

// ---------- table ----------

const UDropdownMenu = resolveComponent("UDropdownMenu");
const muted = (child: ReturnType<typeof h> | string) => h("span", { class: "text-(--ui-text-muted)" }, child);

const COLUMN_LABELS: Record<string, string> = {
  time: "Time",
  name: "Marker",
  type: "Type",
  status: "Status",
  service: "Service",
  environment: "Environment",
  source: "Source",
  creator: "Created by",
};
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;

const columns: TableColumn<Marker>[] = [
  selectionColumn<Marker>(),
  {
    id: "time",
    header: sortHeader("Time"),
    cell: ({ row }) =>
      h("div", { class: "font-mono text-xs tabular-nums text-(--ui-text-muted)" }, [
        h(Timestamp, { date: row.original.startTime, format: "datetime" }),
        row.original.endTime !== null ? h("div", null, ["to ", h(Timestamp, { date: row.original.endTime, format: "datetime" })]) : null,
      ]),
  },
  {
    id: "name",
    header: sortHeader("Marker"),
    enableHiding: false,
    meta: { class: { td: "max-w-[28rem]" } },
    cell: ({ row }) =>
      h("div", { class: "flex min-w-0 items-baseline gap-2" }, [
        h(
          "a",
          {
            href: fullPage(row.original),
            class: `${ROW_NAME_LINK} shrink-0 max-w-full truncate hover:underline`,
            onClick: (event: MouseEvent) => openFromName(event),
          },
          [h(HighlightedText, { text: row.original.name, query: search.value })],
        ),
        row.original.description ? h(HighlightedText, { text: row.original.description, query: search.value, class: "min-w-0 truncate text-xs text-(--ui-text-muted)" }) : null,
      ]),
  },
  { id: "type", header: sortHeader("Type"), cell: ({ row }) => h(MarkerType, { type: row.original.type }) },
  {
    id: "status",
    header: sortHeader("Status"),
    cell: ({ row }) => {
      const meta = markerStatusMeta(row.original.status);
      return meta ? h(StatusText, { meta }) : muted("—");
    },
  },
  { id: "service", header: sortHeader("Service"), cell: ({ row }) => h("span", { class: "font-mono text-xs text-(--ui-text-muted)" }, row.original.service ?? "All") },
  { id: "environment", header: sortHeader("Environment"), cell: ({ row }) => h("span", { class: "font-mono text-xs text-(--ui-text-muted)" }, row.original.environment ?? "—") },
  { id: "source", header: sortHeader("Source"), cell: ({ row }) => h("span", { class: "font-mono text-xs text-(--ui-text-muted)" }, row.original.source ?? "—") },
  { id: "creator", header: sortHeader("Created by"), cell: ({ row }) => muted(creatorOf(row.original)) },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) =>
      h(
        "div",
        { class: "text-right", onClick: (event: Event) => event.stopPropagation() },
        h(UDropdownMenu, { items: rowItems(row.original), content: { align: "end" } }, () =>
          h(Button, { ...ROW_ACTIONS_BUTTON, size: "icon-sm", "aria-label": `Actions for ${row.original.name}` }, () => h(IconGlyph, { icon: ROW_ACTIONS_ICON })),
        ),
      ),
  },
];

const sorting = listSorting({ sort, customSort, setSort });
const SORT_OPTIONS = ["time", "name", "type", "status", "service", "environment", "source", "creator"].map((key) => ({ key, label: columnLabel(key) }));
const columnPinning = ref({ left: ["select"], right: ["actions"] });
// Environment and source start hidden; mergeDefaults keeps that for people who saved column choices before.
const columnVisibility = useLocalStorage<Record<string, boolean>>("loglane.markers.columns", { environment: false, source: false }, { mergeDefaults: true });
const table = useTemplateRef("table");
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Markers" description="Deploys, releases and incidents, drawn on every time chart.">
      <template #actions>
        <TimeframePicker :range="range" :max-days="settings?.maxQueryDays" @apply="applyRange" />
        <Button variant="secondary" size="sm" @click="ciOpen = true"><Icon :icon="TerminalIcon" />Send from CI</Button>
        <Button size="sm" @click="openCreate"><Icon :icon="PlusIcon" />New marker</Button>
      </template>
    </PageHeader>

    <div v-if="failed && !markers" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search names, descriptions, releases and commits"
          :selecting="selectedRows.length > 0"
          :filters-active="filtersOn"
          :filter-properties="filterProperties"
          :filter-values="filters"
          :filter-counts="filterCounts"
          :sort-options="SORT_OPTIONS"
          :sort="sort"
          :custom-sort="customSort"
          :columns="table?.tableApi"
          :column-label="columnLabel"
          reload
          :reloading="reloading"
          @filter="setFilter"
          @sort="setSort"
          @refresh="load"
        >
          <template #start>
            <span class="pl-2.5 text-xs text-(--ui-text-muted)">
              <template v-if="markers"><span class="font-mono tabular-nums">{{ filteredRows.length }}</span> {{ filteredRows.length === 1 ? "marker" : "markers" }}</template>
            </span>
          </template>
          <template #bulk>
            <BulkActionBar :selected-count="selectedRows.length" :loading="bulkDeleting" @delete="bulkOpen = true" @clear="clearSelection" />
          </template>
        </TableToolbar>
        <FilterBar :properties="filterProperties" :filters="filters" :counts="filterCounts" @update="setFilter" @clear="clearFilters" />
      </ListHeader>

      <!-- A class, not v-show: UTable does not pass v-show to its root. -->
      <UTable
        ref="table"
        :class="{ hidden: !!empty }"
        v-model:row-selection="rowSelection"
        v-model:column-pinning="columnPinning"
        v-model:column-visibility="columnVisibility"
        v-model:sorting="sorting"
        :sorting-options="{ manualSorting: true }"
        :get-row-id="(row: Marker) => row.id"
        :data="rows"
        :columns="columns"
        :ui="LIST_TABLE_UI"
        :loading="loading"
        @select="openRow"
      >
        <template #empty>
          <div class="flex flex-col gap-3 py-2"><USkeleton v-for="n in 5" :key="n" class="h-5 w-full" /></div>
        </template>
      </UTable>

      <ListEmptyState v-if="empty" :empty="empty" :count="hiddenCount" :query="search" one="marker" many="markers" :icon="PinIcon" class="border-y border-(--ui-border)" @clear="clearFilters" @clear-search="search = ''">
        <Button size="sm" variant="secondary" @click="ciOpen = true"><Icon :icon="TerminalIcon" />Send from CI</Button>
        <Button size="sm" variant="secondary" @click="openCreate"><Icon :icon="PlusIcon" />New marker</Button>
      </ListEmptyState>
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="marker" many="markers" @clear="clearFilters" />
      <TablePagination v-if="!empty" v-model:page="page" v-model:per-page="perPage" :total-pages="totalPages" :total="filteredRows.length" one="marker" many="markers" :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]" />
    </template>

    <MarkerCiModal v-model:open="ciOpen" />

    <MarkerModal v-model:open="editorOpen" :marker="editing" :busy="saving" @submit="save" />
    <ConfirmModal
      v-model:open="deleteOpen"
      :title="`Delete “${deleting?.name ?? ''}”?`"
      description="It goes from every chart. This cannot be undone."
      confirm-label="Delete marker"
      :busy="removing"
      @confirm="remove"
    />
    <BulkDeleteModal v-model="bulkOpen" :count="selectedRows.length" one="marker" many="markers" :loading="bulkDeleting" detail="They go from every chart. This cannot be undone." @confirm="bulkDelete" />
  </div>
</template>

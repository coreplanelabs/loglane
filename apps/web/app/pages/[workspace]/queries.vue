<script setup lang="ts">
import PersonName from "~/components/PersonName.vue";
import type { TableColumn, TableRow } from "@nuxt/ui";
import { useLocalStorage } from "@vueuse/core";
import { NuxtLink } from "#components";
import NameModal from "~/components/library/NameModal.vue";
import BulkActionBar from "~/components/tables/BulkActionBar.vue";
import BulkDeleteModal from "~/components/tables/BulkDeleteModal.vue";
import FilterBar from "~/components/tables/FilterBar.vue";
import HiddenByFilters from "~/components/tables/HiddenByFilters.vue";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import ListEmptyState from "~/components/tables/ListEmptyState.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TablePagination from "~/components/tables/TablePagination.vue";
import TableToolbar, { type TablePreset } from "~/components/tables/TableToolbar.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { Icon, IconGlyph } from "~/components/ui/icon";
import { useApi } from "~/composables/useApi";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import { useSession } from "~/composables/useSession";
import { useTabChips } from "~/composables/useTabChips";
import { getApiError, type SavedQuery } from "~/utils/api-types";
import { AlertCircleIcon, ArrowUpRight01Icon, BookmarkIcon, ChartLineIcon, CopyIcon, DatabaseIcon, ListIcon, PencilIcon, TrashIcon, UserIcon } from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter, valuesInRows } from "~/utils/list-filters";
import { copyName } from "~/utils/saved-queries";
import { selectionColumn } from "~/utils/table-selection";
import { listSorting, sortHeader } from "~/utils/table-sort";
import { LIST_TABLE_UI, ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON, ROW_NAME_LINK, rowLinkOptions, TABLE_GUTTER } from "~/utils/table-rows";
import { VIEW_LABELS } from "~/utils/telemetry/labels";
import { encodeExplorerQuery } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Queries · Loglane" });

const api = useApi();
const toast = useToast();
const { session } = useSession();

const queries = ref<SavedQuery[] | null>(null);
const failed = ref<string | null>(null);
const reloading = ref(false);

async function load() {
  reloading.value = true;
  try {
    queries.value = await api.queries.list();
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the saved queries.", error).message;
    // A failed reload keeps the rows already on screen and says so.
    if (queries.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    reloading.value = false;
  }
}
onMounted(load);

// A query made with an API key records no author.
const NO_AUTHOR = "none";
const creatorOf = (query: SavedQuery) => query.createdBy ?? NO_AUTHOR;
const me = computed(() => session.value?.user?.id ?? null);
// createdBy is a user id: the workspace's members name it.
const { label: personLabel, load: loadMembers } = useMembers();
onMounted(() => void loadMembers().catch(() => null));

const FILTER_KEYS = ["tab", "view", "dataset", "creator"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const matchesQuery = (query: SavedQuery, { tab, view, dataset, creator }: ListFilters<FilterKey>) =>
  (tab !== "mine" || (!!me.value && query.createdBy === me.value)) &&
  (!view || matchesListFilter(query.query.view, view)) &&
  (!dataset || matchesListFilter(query.query.datasets, dataset)) &&
  (!creator || matchesListFilter(creatorOf(query), creator));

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
} = useRecordList<SavedQuery, FilterKey>({
  rows: queries,
  filterKeys: FILTER_KEYS,
  defaultSort: { key: "updated", direction: "desc" },
  matches: matchesQuery,
  searchFields: (query) => [query.name, query.description],
  sortValue: (query, key) => {
    if (key === "name") return query.name;
    if (key === "view") return VIEW_LABELS[query.query.view];
    if (key === "datasets") return query.query.datasets.join(", ");
    if (key === "creator") return query.createdBy ? personLabel(query.createdBy) : null;
    if (key === "created") return query.createdAt;
    if (key === "editor") return personLabel(query.lastEditedBy ?? query.createdBy);
    return query.updatedAt;
  },
});

const tab = computed(() => filters.value.tab ?? "all");
const presets = computed<TablePreset[]>(() => [
  { id: "all", label: "All", icon: ListIcon, description: "Every saved query." },
  ...(me.value
    ? [
        {
          id: "mine",
          label: "Mine",
          icon: UserIcon,
          description: "Queries you saved.",
          empty: { title: "You have not saved a query yet", description: "Build a query in Explorer and press Save query to keep it here." },
        },
      ]
    : []),
]);
const presetCount = (id: string) => (queries.value ? queries.value.filter((query) => matchesQuery(query, id === "all" ? {} : { tab: id })).length : null);
const switchTab = useTabChips<FilterKey>({
  tab: () => tab.value,
  chips: () => {
    const { tab: _tab, ...chips } = filters.value;
    return chips;
  },
  show: (next, chips) => setFilters({ ...chips, tab: next === "all" ? "" : next }),
});
function applyPreset(id: string) {
  switchTab(id);
  clearSelection();
}

const filterProperties = computed<ListFilterProperty[]>(() => {
  const all = allRows.value;
  return [
    {
      key: "view",
      label: "View",
      icon: ChartLineIcon,
      plural: "views",
      options: (Object.keys(VIEW_LABELS) as Array<keyof typeof VIEW_LABELS>)
        .filter((view) => all.some((query) => query.query.view === view) || filters.value.view?.includes(view))
        .map((view) => ({ value: view, label: VIEW_LABELS[view] })),
    },
    {
      key: "dataset",
      label: "Dataset",
      icon: DatabaseIcon,
      plural: "datasets",
      options: valuesInRows(all, (query) => query.query.datasets, filters.value.dataset).map((value) => ({ value, label: value })),
    },
    {
      key: "creator",
      label: "Created by",
      icon: UserIcon,
      plural: "people",
      options: valuesInRows(all, creatorOf, filters.value.creator).map((value) => ({
        value,
        label: value === NO_AUTHOR ? "No author" : value === me.value ? `${personLabel(value)} (you)` : personLabel(value),
      })),
    },
  ];
});

// The preset owns the tab; the chips, Clear and the hidden count cover the filters on top of it.
const presetOnly = computed((): ListFilters<FilterKey> => (filters.value.tab ? { tab: filters.value.tab } : {}));
const {
  filtersOn,
  counts: filterCounts,
  hiddenCount,
} = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesQuery, cleared: () => presetOnly.value });
function clearFilters() {
  setFilters(presetOnly.value);
}

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: { title: "No saved queries yet", description: "Build a query in Explorer and press Save query to keep it here." },
  tab: () => presets.value.find((preset) => preset.id === tab.value)?.empty,
});

const openHref = (query: SavedQuery) => wp({ path: "/explore", query: { q: encodeExplorerQuery(query.query), saved: query.id } });
function openRow(event: Event, row: TableRow<SavedQuery>) {
  void navigateTo(openHref(row.original), rowLinkOptions(event));
}

// Rename, duplicate and delete, one row at a time.
const busy = ref(false);
const renaming = ref<SavedQuery | null>(null);
const deleting = ref<SavedQuery | null>(null);
const renameOpen = computed({
  get: () => !!renaming.value,
  set: (open) => {
    if (!open) renaming.value = null;
  },
});
const deleteOpen = computed({
  get: () => !!deleting.value,
  set: (open) => {
    if (!open) deleting.value = null;
  },
});

async function rename(value: { name: string; description: string | null }) {
  const query = renaming.value;
  if (!query) return;
  busy.value = true;
  try {
    await api.queries.update(query.id, { version: query.version, ...value });
    renaming.value = null;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not rename the query.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

async function duplicate(query: SavedQuery) {
  try {
    await api.queries.create({
      name: copyName(
        query.name,
        (queries.value ?? []).map((q) => q.name),
      ),
      description: query.description,
      query: query.query,
    });
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not duplicate the query.", error).message, color: "error" });
  }
}

async function confirmDelete() {
  const query = deleting.value;
  if (!query) return;
  busy.value = true;
  try {
    await api.queries.remove(query.id);
    deleting.value = null;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete the query.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

// Bulk delete runs every delete, then says how many went through.
const bulkOpen = ref(false);
const bulkDeleting = ref(false);
async function bulkDelete() {
  const targets = selectedRows.value;
  if (!targets.length) return;
  bulkDeleting.value = true;
  try {
    const results = await Promise.allSettled(targets.map((query) => api.queries.remove(query.id)));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    toast.add({
      title: failedCount ? `Deleted ${done} of ${targets.length} queries` : `Deleted ${done} ${done === 1 ? "query" : "queries"}`,
      description: failedCount ? `${failedCount} could not be deleted.` : undefined,
      color: failedCount ? "warning" : undefined,
    });
    clearSelection();
    bulkOpen.value = false;
    await load();
  } finally {
    bulkDeleting.value = false;
  }
}

const rowItems = (query: SavedQuery) => [
  [
    { label: "Open in Explorer", icon: ChartLineIcon, onSelect: () => void navigateTo(openHref(query)) },
    { label: "Rename…", icon: PencilIcon, onSelect: () => (renaming.value = query) },
    { label: "Duplicate", icon: CopyIcon, onSelect: () => void duplicate(query) },
  ],
  [{ label: "Delete…", icon: TrashIcon, color: "error" as const, onSelect: () => (deleting.value = query) }],
];

const UDropdownMenu = resolveComponent("UDropdownMenu");
const dimmed = (text: string) => h("span", { class: "text-(--ui-text-dimmed)" }, text);

const COLUMN_LABELS: Record<string, string> = {
  name: "Name",
  view: "View",
  datasets: "Datasets",
  creator: "Created by",
  created: "Created",
  updated: "Changed",
  editor: "Changed by",
};
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;

const columns: TableColumn<SavedQuery>[] = [
  selectionColumn<SavedQuery>(),
  {
    id: "name",
    header: sortHeader("Name"),
    enableHiding: false,
    meta: { class: { td: "max-w-[28rem]" } },
    cell: ({ row }) =>
      h("div", { class: "flex min-w-0 items-baseline gap-2" }, [
        h(NuxtLink, { to: openHref(row.original), class: `${ROW_NAME_LINK} shrink-0 max-w-full truncate`, onClick: (event: Event) => event.stopPropagation() }, () =>
          h(HighlightedText, { text: row.original.name, query: search.value }),
        ),
        row.original.description ? h(HighlightedText, { text: row.original.description, query: search.value, class: "min-w-0 truncate text-xs text-(--ui-text-muted)" }) : null,
      ]),
  },
  {
    id: "view",
    header: sortHeader("View"),
    cell: ({ row }) =>
      h("span", { class: "inline-flex items-center gap-1.5 text-(--ui-text-muted)" }, [
        h(IconGlyph, { icon: ChartLineIcon, class: "size-3.5 text-(--ui-text-dimmed)" }),
        VIEW_LABELS[row.original.query.view],
      ]),
  },
  {
    id: "datasets",
    header: sortHeader("Datasets"),
    cell: ({ row }) => {
      const datasets = row.original.query.datasets;
      if (!datasets.length) return dimmed("All");
      return h(
        "span",
        { class: "font-mono text-xs text-(--ui-text-muted)", title: datasets.join(", ") },
        datasets.length > 2 ? `${datasets.slice(0, 2).join(", ")} +${datasets.length - 2}` : datasets.join(", "),
      );
    },
  },
  {
    id: "creator",
    header: sortHeader("Created by"),
    cell: ({ row }) => h("span", { class: "text-(--ui-text-muted)" }, h(PersonName, { userId: row.original.createdBy })),
  },
  {
    id: "created",
    header: sortHeader("Created"),
    cell: ({ row }) => h("span", { class: "text-(--ui-text-muted)" }, h(Timestamp, { date: row.original.createdAt, format: "relative", action: "Created" })),
  },
  {
    id: "updated",
    header: sortHeader("Changed"),
    cell: ({ row }) => h("span", { class: "text-(--ui-text-muted)" }, h(Timestamp, { date: row.original.updatedAt, format: "relative", action: "Changed" })),
  },
  {
    id: "editor",
    header: sortHeader("Changed by"),
    cell: ({ row }) => h("span", { class: "text-(--ui-text-muted)" }, h(PersonName, { userId: row.original.lastEditedBy ?? row.original.createdBy })),
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) =>
      h(
        "div",
        { class: "text-right", onClick: (event: Event) => event.stopPropagation() },
        h(UDropdownMenu, { items: rowItems(row.original), content: { align: "end" } }, () =>
          h(Button, { ...ROW_ACTIONS_BUTTON, size: "icon-sm" }, () => h(IconGlyph, { icon: ROW_ACTIONS_ICON })),
        ),
      ),
  },
];

const sorting = listSorting({ sort, customSort, setSort });
const SORT_OPTIONS = ["name", "view", "datasets", "creator", "created", "updated", "editor"].map((key) => ({ key, label: columnLabel(key) }));
const columnPinning = ref({ left: ["select"], right: ["actions"] });
const columnVisibility = useLocalStorage<Record<string, boolean>>("loglane.queries.columns", { created: false });
const table = useTemplateRef("table");
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Queries" description="Queries saved from Explorer. Dashboard widgets keep their own copy." />

    <div v-if="failed && !queries" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search saved queries"
          :presets="presets.length > 1 ? presets : []"
          :active-preset="tab"
          :preset-count="presetCount"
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
          @preset="applyPreset"
          @filter="setFilter"
          @sort="setSort"
          @refresh="load"
        >
          <template #start>
            <span v-if="presets.length <= 1" class="pl-2.5 text-xs text-(--ui-text-muted)">
              <template v-if="queries"><span class="font-mono tabular-nums">{{ filteredRows.length }}</span> {{ filteredRows.length === 1 ? "query" : "queries" }}</template>
            </span>
          </template>
          <template #bulk>
            <BulkActionBar :selected-count="selectedRows.length" :loading="bulkDeleting" @delete="bulkOpen = true" @clear="clearSelection" />
          </template>
        </TableToolbar>
        <FilterBar :properties="filterProperties" :filters="filters" :counts="filterCounts" :base="presetOnly" @update="setFilter" @clear="clearFilters" />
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
        :get-row-id="(row: SavedQuery) => row.id"
        :data="rows"
        :columns="columns"
        :ui="LIST_TABLE_UI"
        :loading="loading"
        @select="openRow"
      >
        <template #empty>
          <div class="py-12 text-center text-sm text-(--ui-text-muted)">Loading saved queries…</div>
        </template>
      </UTable>

      <ListEmptyState v-if="empty" :empty="empty" :count="hiddenCount" :query="search" one="query" many="queries" :icon="BookmarkIcon" class="border-y border-(--ui-border)" @clear="clearFilters" @clear-search="search = ''">
        <Button size="sm" variant="secondary" @click="navigateTo(wp('/explore'))">Open Explorer</Button>
      </ListEmptyState>
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="query" many="queries" @clear="clearFilters" />
      <TablePagination v-if="!empty" v-model:page="page" v-model:per-page="perPage" :total-pages="totalPages" :total="filteredRows.length" one="query" many="queries" :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]" />
    </template>

    <NameModal
      v-model:open="renameOpen"
      title="Rename query"
      submit-label="Rename"
      :busy="busy"
      :initial-name="renaming?.name"
      :initial-description="renaming?.description"
      @submit="rename"
    />

    <UModal v-model:open="deleteOpen" :title="`Delete “${deleting?.name}”?`" :icon="AlertCircleIcon">
      <template #body>
        <p class="text-sm text-(--ui-text-muted)">The query is deleted for everyone. Dashboards keep their own copies, so their widgets are not affected. This cannot be undone.</p>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="deleting = null">Cancel</Button>
          <Button variant="destructive" :loading="busy" @click="confirmDelete">Delete</Button>
        </div>
      </template>
    </UModal>

    <BulkDeleteModal
      v-model="bulkOpen"
      :count="selectedRows.length"
      one="query"
      many="queries"
      :loading="bulkDeleting"
      detail="The queries are deleted for everyone. Dashboards keep their own copies, so their widgets are not affected. This cannot be undone."
      @confirm="bulkDelete"
    />
  </div>
</template>

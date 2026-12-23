<script setup lang="ts">
import PersonName from "~/components/PersonName.vue";
import type { TableColumn, TableRow } from "@nuxt/ui";
import { useLocalStorage } from "@vueuse/core";
import { NuxtLink } from "#components";
import BulkActionBar from "~/components/tables/BulkActionBar.vue";
import BulkDeleteModal from "~/components/tables/BulkDeleteModal.vue";
import FilterBar from "~/components/tables/FilterBar.vue";
import HiddenByFilters from "~/components/tables/HiddenByFilters.vue";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import ListEmptyState from "~/components/tables/ListEmptyState.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TablePagination from "~/components/tables/TablePagination.vue";
import TableToolbar from "~/components/tables/TableToolbar.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { Icon, IconGlyph } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import { useDatasetsApi } from "~/composables/api/datasets";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import { getApiError } from "~/utils/api-types";
import type { Dataset } from "~/utils/datasets-types";
import { AlertCircleIcon, ArrowUpRight01Icon, CircleIcon, LayersIcon, PlusIcon, ShieldCheckIcon, TrashIcon, ZapIcon } from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter } from "~/utils/list-filters";
import { selectionColumn } from "~/utils/table-selection";
import { listSorting, sortHeader } from "~/utils/table-sort";
import { LIST_TABLE_UI, ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON, ROW_NAME_LINK, rowLinkOptions, TABLE_GUTTER } from "~/utils/table-rows";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
// createdBy is a user id: the workspace's members name it.
const { label: personLabel } = useMembers();
useSeoMeta({ title: "Datasets · Loglane" });

const api = useDatasetsApi();
const toast = useToast();

const datasets = ref<Dataset[] | null>(null);
const autoCreateLimit = ref(0);
const failed = ref<string | null>(null);
const reloading = ref(false);

async function load() {
  reloading.value = true;
  try {
    const response = await api.list();
    datasets.value = response.datasets;
    autoCreateLimit.value = response.autoCreateLimit;
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the datasets.", error).message;
    if (datasets.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    reloading.value = false;
  }
}
onMounted(load);

const generatedCount = computed(() => (datasets.value ?? []).filter((dataset) => dataset.generated).length);
const activeRules = (dataset: Dataset): number => dataset.rules.filter((rule) => rule.enabled).length;
const stateOf = (dataset: Dataset) => (dataset.enabled ? "enabled" : "disabled");
const originOf = (dataset: Dataset) => (dataset.generated ? "ingest" : "created");
const scrubOf = (dataset: Dataset) => (dataset.scrub ? "enabled" : "disabled");

const FILTER_KEYS = ["state", "origin", "scrub"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const matchesDataset = (dataset: Dataset, { state, origin, scrub }: ListFilters<FilterKey>) =>
  (!state || matchesListFilter(stateOf(dataset), state)) && (!origin || matchesListFilter(originOf(dataset), origin)) && (!scrub || matchesListFilter(scrubOf(dataset), scrub));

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
} = useRecordList<Dataset, FilterKey>({
  rows: datasets,
  filterKeys: FILTER_KEYS,
  defaultSort: { key: "name", direction: "asc" },
  matches: matchesDataset,
  searchFields: (dataset) => [dataset.slug, dataset.description],
  sortValue: (dataset, key) => {
    if (key === "state") return stateOf(dataset);
    if (key === "origin") return dataset.generated ? "Ingest" : dataset.createdBy ? personLabel(dataset.createdBy) : "Loglane";
    if (key === "rules") return activeRules(dataset);
    if (key === "scrub") return scrubOf(dataset);
    if (key === "created") return dataset.createdAt;
    if (key === "updated") return dataset.updatedAt;
    return dataset.slug;
  },
});

const filterProperties = computed<ListFilterProperty[]>(() => [
  {
    key: "state",
    label: "State",
    icon: CircleIcon,
    plural: "states",
    options: [
      { value: "enabled", label: "Enabled" },
      { value: "disabled", label: "Disabled" },
    ],
  },
  {
    key: "origin",
    label: "Created by",
    icon: ZapIcon,
    plural: "origins",
    options: [
      { value: "created", label: "Created here" },
      { value: "ingest", label: "Created by ingest" },
    ],
  },
  {
    key: "scrub",
    label: "Scrubbing",
    icon: ShieldCheckIcon,
    plural: "states",
    options: [
      { value: "enabled", label: "Scrubbing enabled" },
      { value: "disabled", label: "Scrubbing disabled" },
    ],
  },
]);
const { filtersOn, counts: filterCounts, hiddenCount } = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesDataset });
function clearFilters() {
  setFilters({});
}

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: {
    title: "No datasets yet",
    description: "A dataset is created the first time an event names it, with secret scrubbing on. Create one here to set its rules before any event arrives.",
  },
});

const href = (dataset: Dataset) => wp(`/settings/datasets/${encodeURIComponent(dataset.slug)}`);
function openRow(event: Event, row: TableRow<Dataset>) {
  void navigateTo(href(row.original), rowLinkOptions(event));
}

// ---------- create ----------

const createOpen = ref(false);
const slug = ref("");
const busy = ref(false);
const slugValid = computed(() => /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(slug.value.trim()));

watch(createOpen, (open) => {
  if (open) slug.value = "";
});

async function create() {
  if (!slugValid.value) return;
  busy.value = true;
  try {
    const dataset = await api.create({ slug: slug.value.trim() });
    createOpen.value = false;
    await navigateTo(href(dataset));
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not create the dataset.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

// ---------- delete ----------

const DELETE_DETAIL = "Their settings and rules are deleted. Events already stored stay. The next event sent to one creates it again, with secret scrubbing on and no rules.";
const deleting = ref<Dataset | null>(null);
const deleteOpen = computed({
  get: () => deleting.value !== null,
  set: (open) => {
    if (!open) deleting.value = null;
  },
});
const deleteBusy = ref(false);
async function confirmDelete() {
  const dataset = deleting.value;
  if (!dataset) return;
  deleteBusy.value = true;
  try {
    await api.remove(dataset.slug);
    deleting.value = null;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete the dataset.", error).message, color: "error" });
  } finally {
    deleteBusy.value = false;
  }
}

const bulkOpen = ref(false);
const bulkDeleting = ref(false);
async function bulkDelete() {
  const targets = selectedRows.value;
  if (!targets.length) return;
  bulkDeleting.value = true;
  try {
    const results = await Promise.allSettled(targets.map((dataset) => api.remove(dataset.slug)));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    toast.add({
      title: failedCount ? `Deleted ${done} of ${targets.length} datasets` : `Deleted ${done} ${done === 1 ? "dataset" : "datasets"}`,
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

// ---------- table ----------

const rowItems = (dataset: Dataset) => [
  [{ label: "Edit rules", icon: ArrowUpRight01Icon, onSelect: () => void navigateTo(href(dataset)) }],
  [{ label: "Delete…", icon: TrashIcon, color: "error" as const, onSelect: () => (deleting.value = dataset) }],
];

const UDropdownMenu = resolveComponent("UDropdownMenu");
const muted = (child: ReturnType<typeof h> | string) => h("span", { class: "text-(--ui-text-muted)" }, child);
const dimmed = (text: string) => h("span", { class: "text-(--ui-text-dimmed)" }, text);

const COLUMN_LABELS: Record<string, string> = { name: "Name", state: "State", origin: "Created by", rules: "Rules", scrub: "Scrubbing", created: "Created", updated: "Changed" };
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;

const columns: TableColumn<Dataset>[] = [
  selectionColumn<Dataset>(),
  {
    id: "name",
    header: sortHeader("Name"),
    enableHiding: false,
    meta: { class: { td: "max-w-[28rem]" } },
    cell: ({ row }) =>
      h("div", { class: "flex min-w-0 items-baseline gap-2" }, [
        h(NuxtLink, { to: href(row.original), class: `${ROW_NAME_LINK} shrink-0 max-w-full truncate font-mono`, onClick: (event: Event) => event.stopPropagation() }, () =>
          h(HighlightedText, { text: row.original.slug, query: search.value }),
        ),
        row.original.description ? h(HighlightedText, { text: row.original.description, query: search.value, class: "min-w-0 truncate text-xs text-(--ui-text-muted)" }) : null,
      ]),
  },
  {
    id: "state",
    header: sortHeader("State"),
    cell: ({ row }) =>
      row.original.enabled
        ? h("span", { class: "text-xs text-(--ui-success)" }, "Enabled")
        : h("span", { class: "text-xs text-(--ui-warning)" }, [
            "Disabled",
            row.original.disabledAt ? [" ", h(Timestamp, { date: row.original.disabledAt, format: "relative", action: "Disabled" })] : null,
          ]),
  },
  {
    id: "origin",
    header: sortHeader("Created by"),
    cell: ({ row }) => muted(row.original.generated ? "Ingest" : row.original.createdBy ? h(PersonName, { userId: row.original.createdBy }) : "Loglane"),
  },
  {
    id: "rules",
    header: sortHeader("Rules"),
    cell: ({ row }) => {
      const count = activeRules(row.original);
      return count ? h("span", { class: "font-mono tabular-nums" }, String(count)) : dimmed("None");
    },
  },
  {
    id: "scrub",
    header: sortHeader("Scrubbing"),
    cell: ({ row }) =>
      h("span", { class: ["inline-flex items-center gap-1.5 text-xs", row.original.scrub ? "text-(--ui-text-muted)" : "text-(--ui-warning)"] }, [
        h(IconGlyph, { icon: ShieldCheckIcon, class: "size-3.5" }),
        row.original.scrub ? "Enabled" : "Disabled",
      ]),
  },
  { id: "created", header: sortHeader("Created"), cell: ({ row }) => muted(h(Timestamp, { date: row.original.createdAt, format: "relative", action: "Created" })) },
  { id: "updated", header: sortHeader("Changed"), cell: ({ row }) => muted(h(Timestamp, { date: row.original.updatedAt, format: "relative", action: "Changed" })) },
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
const SORT_OPTIONS = ["name", "state", "origin", "rules", "scrub", "created", "updated"].map((key) => ({ key, label: columnLabel(key) }));
const columnPinning = ref({ left: ["select"], right: ["actions"] });
const columnVisibility = useLocalStorage<Record<string, boolean>>("loglane.datasets.columns", { created: false });
const table = useTemplateRef("table");
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Datasets" description="Where events land, and the rules that drop, sample, mask or scrub them on ingest.">
      <template #actions>
        <Button size="sm" @click="createOpen = true"><Icon :icon="PlusIcon" />New dataset</Button>
      </template>
    </PageHeader>

    <div v-if="failed && !datasets" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search datasets"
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
              <template v-if="datasets"><span class="font-mono tabular-nums">{{ filteredRows.length }}</span> {{ filteredRows.length === 1 ? "dataset" : "datasets" }}</template>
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
        :get-row-id="(row: Dataset) => row.id"
        :data="rows"
        :columns="columns"
        :ui="LIST_TABLE_UI"
        :loading="loading"
        @select="openRow"
      >
        <template #empty>
          <div class="flex flex-col gap-3 py-2"><USkeleton v-for="n in 4" :key="n" class="h-5 w-full" /></div>
        </template>
      </UTable>

      <ListEmptyState v-if="empty" :empty="empty" :count="hiddenCount" :query="search" one="dataset" many="datasets" :icon="LayersIcon" class="border-y border-(--ui-border)" @clear="clearFilters" @clear-search="search = ''">
        <Button size="sm" variant="secondary" @click="createOpen = true"><Icon :icon="PlusIcon" />New dataset</Button>
      </ListEmptyState>
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="dataset" many="datasets" @clear="clearFilters" />
      <TablePagination v-if="!empty" v-model:page="page" v-model:per-page="perPage" :total-pages="totalPages" :total="filteredRows.length" one="dataset" many="datasets" :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]" />
      <p v-if="datasets && datasets.length" class="px-3 py-3 text-xs text-(--ui-text-muted) sm:px-6">
        <span class="font-mono tabular-nums">{{ generatedCount }}</span> of <span class="font-mono tabular-nums">{{ autoCreateLimit }}</span> datasets that ingest can create by itself are in use.
        Past that, events naming a new dataset are refused until it is created here.
      </p>
    </template>

    <UModal v-model:open="createOpen" title="New dataset" description="Events name it in the ingest URL (/v1/<dataset>) or in the x-loglane-dataset header.">
      <template #body>
        <form id="new-dataset" class="flex flex-col gap-1.5" @submit.prevent="create">
          <label for="new-dataset-slug" class="text-xs font-medium text-(--ui-text-muted)">Name</label>
          <Input id="new-dataset-slug" v-model="slug" placeholder="production" maxlength="64" class="font-mono" autofocus />
          <p class="text-xs text-(--ui-text-muted)">Letters, digits, dots, dashes and underscores. Stored in lower case.</p>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="createOpen = false">Cancel</Button>
          <Button type="submit" form="new-dataset" :loading="busy" :disabled="!slugValid">Create</Button>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="deleteOpen" :title="`Delete ${deleting?.slug ?? ''}?`" :icon="AlertCircleIcon">
      <template #body>
        <p class="text-sm text-(--ui-text-muted)">
          Its settings and rules are deleted. Events already stored stay. The next event sent to {{ deleting?.slug }} creates it again, with secret scrubbing on and no rules.
        </p>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="deleting = null">Cancel</Button>
          <Button variant="destructive" :loading="deleteBusy" @click="confirmDelete">Delete</Button>
        </div>
      </template>
    </UModal>
    <BulkDeleteModal v-model="bulkOpen" :count="selectedRows.length" one="dataset" many="datasets" :loading="bulkDeleting" :detail="DELETE_DETAIL" @confirm="bulkDelete" />
  </div>
</template>

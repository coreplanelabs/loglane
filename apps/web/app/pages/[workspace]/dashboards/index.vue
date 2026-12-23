<script setup lang="ts">
import DashboardTemplateCard from "~/components/dashboards/DashboardTemplateCard.vue";
import DashboardTemplatesModal from "~/components/dashboards/DashboardTemplatesModal.vue";
import DashboardTile from "~/components/dashboards/DashboardTile.vue";
import NameModal from "~/components/library/NameModal.vue";
import BulkActionBar from "~/components/tables/BulkActionBar.vue";
import BulkDeleteModal from "~/components/tables/BulkDeleteModal.vue";
import FilterBar from "~/components/tables/FilterBar.vue";
import HiddenByFilters from "~/components/tables/HiddenByFilters.vue";
import ListEmptyState from "~/components/tables/ListEmptyState.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TablePagination from "~/components/tables/TablePagination.vue";
import TableToolbar, { type TablePreset } from "~/components/tables/TableToolbar.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useLocalStorage } from "@vueuse/core";
import { useApi } from "~/composables/useApi";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import { useSession } from "~/composables/useSession";
import { useTabChips } from "~/composables/useTabChips";
import { type Dashboard, getApiError } from "~/utils/api-types";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  ArrowUpRight01Icon,
  CopyIcon,
  LayoutDashboardIcon,
  LayoutTemplateIcon,
  ListIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  UserIcon,
  XIcon,
} from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter, valuesInRows } from "~/utils/list-filters";
import { copyName } from "~/utils/saved-queries";
import { useTemplateRecommendations } from "~/composables/useTemplateRecommendations";
import { DASHBOARD_TEMPLATES, type DashboardTemplate } from "~/utils/telemetry/dashboard-templates";
import { RECOMMENDED_TEMPLATES } from "~/utils/telemetry/template-recommendations";
import { rowLinkOptions, TABLE_GUTTER } from "~/utils/table-rows";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Dashboards · Loglane" });

const api = useApi();
const toast = useToast();
const { session } = useSession();

const dashboards = ref<Dashboard[] | null>(null);
const failed = ref<string | null>(null);
const reloading = ref(false);

async function load() {
  reloading.value = true;
  try {
    dashboards.value = await api.dashboards.list();
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the dashboards.", error).message;
    // A failed reload keeps the rows already on screen and says so.
    if (dashboards.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    reloading.value = false;
  }
}
onMounted(load);

// A dashboard made with an API key records no author.
const NO_AUTHOR = "none";
const creatorOf = (dashboard: Dashboard) => dashboard.createdBy ?? NO_AUTHOR;
const me = computed(() => session.value?.user?.id ?? null);
// createdBy is a user id: the workspace's members name it.
const { label: personLabel, load: loadMembers } = useMembers();
onMounted(() => void loadMembers().catch(() => null));

const FILTER_KEYS = ["tab", "creator"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const matchesDashboard = (dashboard: Dashboard, { tab, creator }: ListFilters<FilterKey>) =>
  (tab !== "mine" || (!!me.value && dashboard.createdBy === me.value)) && (!creator || matchesListFilter(creatorOf(dashboard), creator));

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
} = useRecordList<Dashboard, FilterKey>({
  rows: dashboards,
  filterKeys: FILTER_KEYS,
  defaultSort: { key: "updated", direction: "desc" },
  matches: matchesDashboard,
  searchFields: (dashboard) => [dashboard.name, dashboard.description, ...dashboard.widgets.map((widget) => widget.title)],
  sortValue: (dashboard, key) => {
    if (key === "name") return dashboard.name;
    if (key === "widgets") return dashboard.widgets.length;
    if (key === "creator") return dashboard.createdBy ? personLabel(dashboard.createdBy) : null;
    if (key === "created") return dashboard.createdAt;
    return dashboard.updatedAt;
  },
});

const tab = computed(() => filters.value.tab ?? "all");
const presets = computed<TablePreset[]>(() => [
  { id: "all", label: "All", icon: ListIcon, description: "Every dashboard." },
  ...(me.value
    ? [
        {
          id: "mine",
          label: "Mine",
          icon: UserIcon,
          description: "Dashboards you created.",
          empty: { title: "You have not created a dashboard yet", description: "Press New dashboard, or Add to dashboard on a query in Explorer." },
        },
      ]
    : []),
]);
const presetCount = (id: string) => (dashboards.value ? dashboards.value.filter((dashboard) => matchesDashboard(dashboard, id === "all" ? {} : { tab: id })).length : null);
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

const filterProperties = computed<ListFilterProperty[]>(() => [
  {
    key: "creator",
    label: "Created by",
    icon: UserIcon,
    plural: "people",
    options: valuesInRows(allRows.value, creatorOf, filters.value.creator).map((value) => ({
      value,
      label: value === NO_AUTHOR ? "No author" : value === me.value ? `${personLabel(value)} (you)` : personLabel(value),
    })),
  },
]);

// The preset owns the tab; the chips, Clear and the hidden count cover the filters on top of it.
const presetOnly = computed((): ListFilters<FilterKey> => (filters.value.tab ? { tab: filters.value.tab } : {}));
const {
  filtersOn,
  counts: filterCounts,
  hiddenCount,
} = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesDashboard, cleared: () => presetOnly.value });
function clearFilters() {
  setFilters(presetOnly.value);
}

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: { title: "No dashboards yet", description: "Create one and add queries to it, or press Add to dashboard on a query in Explorer." },
  tab: () => presets.value.find((preset) => preset.id === tab.value)?.empty,
});

const openPath = (dashboard: Dashboard) => wp(`/dashboards/${dashboard.id}`);
function openTile(event: MouseEvent, dashboard: Dashboard) {
  void navigateTo(openPath(dashboard), rowLinkOptions(event));
}
function selectTile(dashboard: Dashboard, value: boolean) {
  const { [dashboard.id]: _was, ...rest } = rowSelection.value;
  rowSelection.value = value ? { ...rest, [dashboard.id]: true } : rest;
}

// ---------- create, rename, duplicate, delete ----------

const busy = ref(false);
const createOpen = ref(false);
const renaming = ref<Dashboard | null>(null);
const deleting = ref<Dashboard | null>(null);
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

async function create(value: { name: string; description: string | null }) {
  busy.value = true;
  try {
    const dashboard = await api.dashboards.create(value);
    createOpen.value = false;
    await navigateTo({ path: openPath(dashboard), query: { edit: "1" } });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not create the dashboard.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

async function rename(value: { name: string; description: string | null }) {
  const dashboard = renaming.value;
  if (!dashboard) return;
  busy.value = true;
  try {
    await api.dashboards.update(dashboard.id, { version: dashboard.version, ...value });
    renaming.value = null;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not rename the dashboard.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

// A copy takes the widgets without their ids, so the server gives them new ones.
async function duplicate(dashboard: Dashboard) {
  try {
    await api.dashboards.create({
      name: copyName(
        dashboard.name,
        (dashboards.value ?? []).map((entry) => entry.name),
      ),
      description: dashboard.description,
      defaultRange: dashboard.defaultRange,
      widgets: dashboard.widgets.map(({ id: _id, ...widget }) => widget),
    });
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not duplicate the dashboard.", error).message, color: "error" });
  }
}

async function confirmDelete() {
  const dashboard = deleting.value;
  if (!dashboard) return;
  busy.value = true;
  try {
    await api.dashboards.remove(dashboard.id);
    deleting.value = null;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete the dashboard.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

// A template becomes an ordinary dashboard, saved with its own copy of every query, and opens. It keeps the
// template's name unless a dashboard already has it.
const templatesOpen = ref(false);
// Someone who has no use for the template row hides it, and it stays hidden in this browser; the header's
// Templates button still opens every template.
const templatesHidden = useLocalStorage("loglane:dashboard-templates-hidden", false);
// Overview and the services this workspace's spans call most, else the default picks.
const { templates: recommended } = useTemplateRecommendations();
const adding = ref<string | null>(null);
async function addTemplate(template: DashboardTemplate) {
  adding.value = template.id;
  try {
    const taken = (dashboards.value ?? []).map((entry) => entry.name);
    const name = taken.some((entry) => entry.toLowerCase() === template.name.toLowerCase()) ? copyName(template.name, taken) : template.name;
    const dashboard = await api.dashboards.create({ name, description: template.description, widgets: template.widgets });
    templatesOpen.value = false;
    await navigateTo(openPath(dashboard));
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not add the dashboard.", error).message, color: "error" });
  } finally {
    adding.value = null;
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
    const results = await Promise.allSettled(targets.map((dashboard) => api.dashboards.remove(dashboard.id)));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    toast.add({
      title: failedCount ? `Deleted ${done} of ${targets.length} dashboards` : `Deleted ${done} ${done === 1 ? "dashboard" : "dashboards"}`,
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

const rowItems = (dashboard: Dashboard) => [
  [
    { label: "Open", icon: ArrowUpRight01Icon, onSelect: () => void navigateTo(openPath(dashboard)) },
    { label: "Edit name and description…", icon: PencilIcon, onSelect: () => (renaming.value = dashboard) },
    { label: "Duplicate", icon: CopyIcon, onSelect: () => void duplicate(dashboard) },
  ],
  [{ label: "Delete…", icon: TrashIcon, color: "error" as const, onSelect: () => (deleting.value = dashboard) }],
];

const COLUMN_LABELS: Record<string, string> = { name: "Name", widgets: "Widgets", creator: "Created by", created: "Created", updated: "Changed" };
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;

const SORT_OPTIONS = ["name", "widgets", "creator", "created", "updated"].map((key) => ({ key, label: columnLabel(key) }));
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Dashboards" description="Queries side by side, over one time range.">
      <template #actions>
        <Button v-if="templatesHidden" variant="secondary" size="sm" @click="templatesOpen = true"><Icon :icon="LayoutTemplateIcon" />Templates</Button>
        <Button size="sm" @click="createOpen = true"><Icon :icon="PlusIcon" />New dashboard</Button>
      </template>
    </PageHeader>

    <div v-if="failed && !dashboards" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <section v-if="!templatesHidden" aria-labelledby="dashboard-templates" class="flex flex-col gap-3 px-3 pt-4 pb-6 sm:px-6">
        <div class="flex items-center justify-between gap-3">
          <h2 id="dashboard-templates" class="text-sm font-medium text-(--ui-text-highlighted)">Start from a template</h2>
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="sm" @click="templatesOpen = true">See all {{ DASHBOARD_TEMPLATES.length }} templates<Icon :icon="ArrowRightIcon" /></Button>
            <UTooltip text="Hide templates">
              <Button variant="ghost" size="icon-sm" aria-label="Hide templates" @click="templatesHidden = true"><Icon :icon="XIcon" /></Button>
            </UTooltip>
          </div>
        </div>
        <ul class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <template v-if="recommended">
            <li v-for="template in recommended" :key="template.id">
              <DashboardTemplateCard :template="template" :busy="adding === template.id" :disabled="!!adding && adding !== template.id" @add="addTemplate(template)" />
            </li>
          </template>
          <li v-for="index in RECOMMENDED_TEMPLATES" v-else :key="index" class="h-[13.25rem] animate-pulse rounded-lg border border-(--ui-border) bg-(--ui-bg-muted)" aria-hidden="true" />
        </ul>
      </section>

      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search dashboards"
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
          reload
          :reloading="reloading"
          @preset="applyPreset"
          @filter="setFilter"
          @sort="setSort"
          @refresh="load"
        >
          <template #start>
            <span v-if="presets.length <= 1" class="pl-2.5 text-xs text-(--ui-text-muted)">
              <template v-if="dashboards"><span class="font-mono tabular-nums">{{ filteredRows.length }}</span> {{ filteredRows.length === 1 ? "dashboard" : "dashboards" }}</template>
            </span>
          </template>
          <template #bulk>
            <BulkActionBar :selected-count="selectedRows.length" :loading="bulkDeleting" @delete="bulkOpen = true" @clear="clearSelection" />
          </template>
        </TableToolbar>
        <FilterBar :properties="filterProperties" :filters="filters" :counts="filterCounts" :base="presetOnly" @update="setFilter" @clear="clearFilters" />
      </ListHeader>

      <div v-if="!empty" class="grid grid-cols-1 gap-4 px-3 py-4 sm:grid-cols-2 sm:px-6 lg:grid-cols-3 2xl:grid-cols-4">
        <template v-if="loading">
          <div v-for="n in 6" :key="n" class="overflow-hidden rounded-lg border border-(--ui-border)" aria-busy="true">
            <USkeleton class="h-32 w-full rounded-none" />
            <div class="flex flex-col gap-1.5 px-3 py-3"><USkeleton class="h-3.5 w-2/3" /><USkeleton class="h-3 w-1/3" /></div>
          </div>
        </template>
        <DashboardTile
          v-for="dashboard in rows"
          v-else
          :key="dashboard.id"
          :dashboard="dashboard"
          :to="openPath(dashboard)"
          :query="search"
          :selected="!!rowSelection[dashboard.id]"
          :selecting="selectedRows.length > 0"
          :items="rowItems(dashboard)"
          @open="(event) => openTile(event, dashboard)"
          @select="(value) => selectTile(dashboard, value)"
        />
      </div>

      <ListEmptyState v-if="empty" :empty="empty" :count="hiddenCount" :query="search" one="dashboard" many="dashboards" :icon="LayoutDashboardIcon" class="border-y border-(--ui-border)" @clear="clearFilters" @clear-search="search = ''">
        <Button size="sm" variant="secondary" @click="createOpen = true"><Icon :icon="PlusIcon" />New dashboard</Button>
      </ListEmptyState>
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="dashboard" many="dashboards" @clear="clearFilters" />
      <TablePagination v-if="!empty" v-model:page="page" v-model:per-page="perPage" :total-pages="totalPages" :total="filteredRows.length" one="dashboard" many="dashboards" :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]" />
    </template>

    <DashboardTemplatesModal v-model:open="templatesOpen" :adding="adding" :recommended="recommended" @add="addTemplate" />
    <NameModal v-model:open="createOpen" title="New dashboard" submit-label="Create" :busy="busy" placeholder="Checkout service" @submit="create" />
    <NameModal
      v-model:open="renameOpen"
      title="Edit dashboard"
      submit-label="Save"
      :busy="busy"
      :initial-name="renaming?.name"
      :initial-description="renaming?.description"
      @submit="rename"
    />

    <UModal v-model:open="deleteOpen" :title="`Delete “${deleting?.name}”?`" :icon="AlertCircleIcon">
      <template #body>
        <p class="text-sm text-(--ui-text-muted)">The dashboard and its widgets are deleted for everyone. Saved queries are not affected. This cannot be undone.</p>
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
      one="dashboard"
      many="dashboards"
      :loading="bulkDeleting"
      detail="The dashboards and their widgets are deleted for everyone. Saved queries are not affected. This cannot be undone."
      @confirm="bulkDelete"
    />
  </div>
</template>

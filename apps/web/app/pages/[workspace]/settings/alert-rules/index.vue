<script setup lang="ts">
import NewRuleModal from "~/components/alerts/NewRuleModal.vue";
import { decodeExplorerQuery } from "~/utils/telemetry/query";
import type { TableColumn, TableRow } from "@nuxt/ui";
import { useLocalStorage } from "@vueuse/core";
import { NuxtLink } from "#components";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import StatusText from "~/components/StatusText.vue";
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
import { useAlertsApi } from "~/composables/api/alerts";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import { useTabChips } from "~/composables/useTabChips";
import { type AlertRule, RULE_STATUS_META, type RuleStatus, ruleSummary, SEVERITY_META } from "~/utils/alerts-types";
import { getApiError } from "~/utils/api-types";
import { ActivityIcon, AlertCircleIcon, BellIcon, ChartLineIcon, CircleIcon, ListIcon, PencilIcon, PlusIcon, TrashIcon, TriangleAlertIcon } from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter } from "~/utils/list-filters";
import { selectionColumn } from "~/utils/table-selection";
import { listSorting, sortHeader } from "~/utils/table-sort";
import { LIST_TABLE_UI, ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON, ROW_NAME_LINK, rowLinkOptions, TABLE_GUTTER } from "~/utils/table-rows";
import { calculationLabel, encodeExplorerQuery } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Alert rules · Loglane" });

const api = useAlertsApi();
const toast = useToast();

const rules = ref<AlertRule[] | null>(null);
const failed = ref<string | null>(null);
const reloading = ref(false);

async function load() {
  reloading.value = true;
  try {
    rules.value = await api.rules.list();
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the alert rules.", error).message;
    if (rules.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    reloading.value = false;
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void load();
  timer = setInterval(() => void load(), 30_000);
});
onBeforeUnmount(() => clearInterval(timer));

// The default order: firing first, then errors, then the rest; rules come back by name, so ties keep that.
const STATUS_ORDER: Record<RuleStatus, number> = { firing: 0, error: 1, no_data: 2, ok: 3, pending: 4, disabled: 5 };
const byName = computed(() => (rules.value ? [...rules.value].sort((a, b) => a.name.localeCompare(b.name)) : null));

const FILTER_KEYS = ["tab", "status", "severity"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const matchesRule = (rule: AlertRule, { tab, status, severity }: ListFilters<FilterKey>) =>
  (tab !== "firing" || rule.status === "firing") &&
  (tab !== "disabled" || rule.status === "disabled") &&
  (!status || matchesListFilter(rule.status, status)) &&
  (!severity || matchesListFilter(rule.severity, severity));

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
} = useRecordList<AlertRule, FilterKey>({
  rows: byName,
  filterKeys: FILTER_KEYS,
  defaultSort: { key: "status", direction: "asc" },
  matches: matchesRule,
  searchFields: (rule) => [rule.name, rule.lastError],
  sortValue: (rule, key) => {
    if (key === "name") return rule.name;
    if (key === "condition") return `${what(rule)} ${ruleSummary(rule)}`;
    if (key === "groups") return rule.query.groupBys.map((group) => group.value).join(", ");
    if (key === "severity") return rule.severity === "critical" ? 1 : 0;
    if (key === "checked") return rule.lastEvaluatedAt;
    if (key === "created") return rule.createdAt;
    if (key === "updated") return rule.updatedAt;
    return STATUS_ORDER[rule.status];
  },
});

const tab = computed(() => filters.value.tab ?? "all");
const presets: TablePreset[] = [
  { id: "all", label: "All", icon: ListIcon, description: "Every alert rule." },
  {
    id: "firing",
    label: "Firing",
    icon: BellIcon,
    description: "Rules with an open incident.",
    empty: { title: "Nothing is firing", description: "Every rule is within its threshold." },
  },
  { id: "disabled", label: "Disabled", icon: CircleIcon, description: "Disabled rules.", empty: { title: "No disabled rules", description: "Every rule is being checked." } },
];
const presetCount = (id: string) => (rules.value ? rules.value.filter((rule) => matchesRule(rule, id === "all" ? {} : { tab: id })).length : null);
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
    key: "status",
    label: "Status",
    icon: ActivityIcon,
    plural: "statuses",
    options: (Object.keys(STATUS_ORDER) as RuleStatus[])
      .filter((status) => allRows.value.some((rule) => rule.status === status) || filters.value.status?.includes(status))
      .map((status) => ({ value: status, label: RULE_STATUS_META[status].label })),
  },
  {
    key: "severity",
    label: "Severity",
    icon: TriangleAlertIcon,
    plural: "severities",
    options: [
      { value: "critical", label: "Critical" },
      { value: "warning", label: "Warning" },
    ],
  },
]);

const presetOnly = computed((): ListFilters<FilterKey> => (filters.value.tab ? { tab: filters.value.tab } : {}));
const {
  filtersOn,
  counts: filterCounts,
  hiddenCount,
} = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesRule, cleared: () => presetOnly.value });
function clearFilters() {
  setFilters(presetOnly.value);
}

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: { title: "No alert rules yet", description: "A rule checks a calculation every minute, such as errors per service, and opens an incident when it crosses a threshold." },
  tab: () => presets.find((preset) => preset.id === tab.value)?.empty,
});

const href = (rule: AlertRule) => wp(`/settings/alert-rules/${rule.id}`);
const exploreHref = (rule: AlertRule) => wp({ path: "/explore", query: { q: encodeExplorerQuery(rule.query) } });
function openRow(event: Event, row: TableRow<AlertRule>) {
  void navigateTo(href(row.original), rowLinkOptions(event));
}
const what = (rule: AlertRule) => (rule.query.calculations[0] ? calculationLabel(rule.query.calculations[0]) : "value");

async function setEnabled(rule: AlertRule, enabled: boolean) {
  try {
    await api.rules.update(rule.id, { enabled, version: rule.version });
    toast.add({ title: enabled ? `Enabled ${rule.name}` : `Disabled ${rule.name}` });
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not change the rule.", error).message, color: "error" });
  }
}

const deleting = ref<AlertRule | null>(null);
const deleteOpen = computed({
  get: () => deleting.value !== null,
  set: (open) => {
    if (!open) deleting.value = null;
  },
});
const deleteBusy = ref(false);
async function confirmDelete() {
  const rule = deleting.value;
  if (!rule) return;
  deleteBusy.value = true;
  try {
    await api.rules.remove(rule.id);
    deleting.value = null;
    toast.add({ title: "Rule deleted" });
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete the rule.", error).message, color: "error" });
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
    const results = await Promise.allSettled(targets.map((rule) => api.rules.remove(rule.id)));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    toast.add({
      title: failedCount ? `Deleted ${done} of ${targets.length} rules` : `Deleted ${done} ${done === 1 ? "rule" : "rules"}`,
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

const rowItems = (rule: AlertRule) => [
  [
    { label: "Edit", icon: PencilIcon, onSelect: () => void navigateTo(href(rule)) },
    { label: "Open in Explorer", icon: ChartLineIcon, onSelect: () => void navigateTo(exploreHref(rule)) },
    { label: rule.enabled ? "Disable" : "Enable", icon: CircleIcon, onSelect: () => void setEnabled(rule, !rule.enabled) },
  ],
  [{ label: "Delete…", icon: TrashIcon, color: "error" as const, onSelect: () => (deleting.value = rule) }],
];

const UDropdownMenu = resolveComponent("UDropdownMenu");
const muted = (child: ReturnType<typeof h> | string) => h("span", { class: "text-(--ui-text-muted)" }, child);
const dimmed = (text: string) => h("span", { class: "text-(--ui-text-dimmed)" }, text);

const COLUMN_LABELS: Record<string, string> = {
  name: "Name",
  status: "Status",
  condition: "Condition",
  groups: "Per",
  severity: "Severity",
  checked: "Checked",
  created: "Created",
  updated: "Changed",
};
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;

const columns: TableColumn<AlertRule>[] = [
  selectionColumn<AlertRule>(),
  {
    id: "name",
    header: sortHeader("Name"),
    enableHiding: false,
    meta: { class: { td: "max-w-[24rem]" } },
    cell: ({ row }) =>
      h("div", { class: "flex min-w-0 flex-col" }, [
        h(NuxtLink, { to: href(row.original), class: `${ROW_NAME_LINK} max-w-full truncate`, onClick: (event: Event) => event.stopPropagation() }, () =>
          h(HighlightedText, { text: row.original.name, query: search.value }),
        ),
        row.original.lastError ? h("span", { class: "truncate text-xs text-(--ui-error)", title: row.original.lastError }, row.original.lastError) : null,
      ]),
  },
  {
    id: "status",
    header: sortHeader("Status"),
    cell: ({ row }) =>
      h("span", { class: "inline-flex items-center gap-2" }, [
        h(StatusText, { meta: RULE_STATUS_META[row.original.status] }),
        row.original.status === "disabled" && row.original.disabledAt
          ? h(Timestamp, { date: row.original.disabledAt, format: "relative", action: "Disabled", class: "text-xs text-(--ui-text-dimmed)" })
          : null,
        row.original.openIncidents > 1 ? h("span", { class: "font-mono text-xs tabular-nums text-(--ui-error)" }, `${row.original.openIncidents} groups`) : null,
      ]),
  },
  {
    id: "condition",
    header: sortHeader("Condition"),
    cell: ({ row }) =>
      h("span", { class: "text-xs text-(--ui-text-muted)" }, [h("span", { class: "font-mono text-(--ui-text)" }, what(row.original)), ` ${ruleSummary(row.original)}`]),
  },
  {
    id: "groups",
    header: sortHeader("Per"),
    cell: ({ row }) =>
      row.original.query.groupBys.length
        ? h("span", { class: "font-mono text-xs text-(--ui-text-muted)" }, row.original.query.groupBys.map((group) => group.value).join(", "))
        : dimmed("-"),
  },
  { id: "severity", header: sortHeader("Severity"), cell: ({ row }) => h(StatusText, { meta: SEVERITY_META[row.original.severity] }) },
  {
    id: "checked",
    header: sortHeader("Checked"),
    cell: ({ row }) => (row.original.lastEvaluatedAt ? muted(h(Timestamp, { date: row.original.lastEvaluatedAt, format: "relative", action: "Checked" })) : dimmed("Not yet")),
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
const SORT_OPTIONS = ["name", "status", "condition", "groups", "severity", "checked", "created", "updated"].map((key) => ({ key, label: columnLabel(key) }));
const columnPinning = ref({ left: ["select"], right: ["actions"] });
const columnVisibility = useLocalStorage<Record<string, boolean>>("loglane.alert-rules.columns", { created: false, updated: false });
const table = useTemplateRef("table");

// New rules are made step by step in a modal; ?new=1 (with an optional ?q= explorer query) opens it.
const route = useRoute();
const newRuleOpen = ref(false);
const newRuleQuery = computed(() => (typeof route.query.q === "string" ? decodeExplorerQuery(route.query.q) : null));
watch(
  () => route.query.new,
  (flag) => {
    if (!flag) return;
    newRuleOpen.value = true;
  },
  { immediate: true },
);
watch(newRuleOpen, (isOpen) => {
  if (!isOpen && (route.query.new || route.query.q)) void navigateTo({ query: { ...route.query, new: undefined, q: undefined } }, { replace: true });
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Alert rules" description="Thresholds over your queries that open an incident and notify when breached.">
      <template #actions>
        <Button size="sm" @click="newRuleOpen = true"><Icon :icon="PlusIcon" />New rule</Button>
      </template>
    </PageHeader>

    <div v-if="failed && !rules" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search rules"
          :presets="presets"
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
        :get-row-id="(row: AlertRule) => row.id"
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

      <ListEmptyState v-if="empty" :empty="empty" :count="hiddenCount" :query="search" one="rule" many="rules" :icon="BellIcon" class="border-y border-(--ui-border)" @clear="clearFilters" @clear-search="search = ''">
        <Button size="sm" variant="secondary" @click="newRuleOpen = true"><Icon :icon="PlusIcon" />New rule</Button>
      </ListEmptyState>
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="rule" many="rules" @clear="clearFilters" />
      <TablePagination v-if="!empty" v-model:page="page" v-model:per-page="perPage" :total-pages="totalPages" :total="filteredRows.length" one="rule" many="rules" :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]" />
    </template>

    <ConfirmModal
      v-model:open="deleteOpen"
      :title="`Delete “${deleting?.name ?? ''}”?`"
      description="It stops being checked and its open incidents are resolved. Past incidents are kept."
      confirm-label="Delete rule"
      :busy="deleteBusy"
      @confirm="confirmDelete"
    />
    <BulkDeleteModal
      v-model="bulkOpen"
      :count="selectedRows.length"
      one="rule"
      many="rules"
      :loading="bulkDeleting"
      detail="They stop being checked and their open incidents are resolved. Past incidents are kept. This cannot be undone."
      @confirm="bulkDelete"
    />
    <NewRuleModal v-model:open="newRuleOpen" :initial-query="newRuleQuery" />
  </div>
</template>

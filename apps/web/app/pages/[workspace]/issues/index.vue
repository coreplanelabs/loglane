<script setup lang="ts">
import ListRow from "~/components/lists/ListRow.vue";
import ServiceSparkline from "~/components/services/ServiceSparkline.vue";
import BulkActionBar from "~/components/tables/BulkActionBar.vue";
import FilterBar from "~/components/tables/FilterBar.vue";
import HiddenByFilters from "~/components/tables/HiddenByFilters.vue";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import ListEmptyState from "~/components/tables/ListEmptyState.vue";
import ListHeader from "~/components/tables/ListHeader.vue";
import TablePagination from "~/components/tables/TablePagination.vue";
import TableToolbar, { type TablePreset } from "~/components/tables/TableToolbar.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useIssuesApi } from "~/composables/api/issues";
import { useIssueTrends } from "~/composables/useIssueTrends";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import { useTabChips } from "~/composables/useTabChips";
import { useTracePanel } from "~/composables/useTracePanel";
import { getApiError } from "~/utils/api-types";
import { AlertCircleIcon, BugIcon, ChartLineIcon, CircleCheckIcon, CircleIcon, EyeOffIcon, ListIcon, ListTreeIcon, RotateCcwIcon, ServerIcon, TagIcon } from "~/utils/icons";
import { formatCount, type Issue, type IssueStatus, issueOccurrencesQuery, issueStatusMeta, issueTitle } from "~/utils/issues-types";
import { type ListFilterProperty, type ListFilters, matchesListFilter, valuesInRows } from "~/utils/list-filters";
import { rowLinkOptions, TABLE_GUTTER } from "~/utils/table-rows";
import { encodeExplorerQuery } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Issues · Loglane" });

const api = useIssuesApi();
const toast = useToast();

// The list is loaded whole, newest first, in pages of the API's largest size, up to a cap: search, the status
// tabs, filters and sorts then work in the browser as every other list does. Past the cap the oldest issues
// stay out, and the page says so.
const PAGE_LIMIT = 100;
const MAX_PAGES = 10;
const issues = ref<Issue[] | null>(null);
const truncated = ref(false);
const failed = ref<string | null>(null);
const reloading = ref(false);
let loadId = 0;

async function load() {
  const id = ++loadId;
  reloading.value = true;
  try {
    const all: Issue[] = [];
    let cursor: string | undefined;
    let pages = 0;
    let more = false;
    do {
      const page = await api.list({ sort: "last_seen", limit: PAGE_LIMIT, cursor });
      if (id !== loadId) return;
      all.push(...page.issues);
      cursor = page.nextCursor ?? undefined;
      more = !!page.nextCursor;
      pages += 1;
    } while (more && pages < MAX_PAGES);
    issues.value = all;
    truncated.value = more;
    failed.value = null;
  } catch (error) {
    if (id !== loadId) return;
    failed.value = getApiError("Loglane could not load the issues.", error).message;
    if (issues.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    if (id === loadId) reloading.value = false;
  }
}
onMounted(load);

// `status` is the preset tab (empty means Open, the default), the others are filter chips.
const FILTER_KEYS = ["status", "service", "exception"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const NO_SERVICE = "none";
const serviceOf = (issue: Issue) => issue.service ?? NO_SERVICE;
const matchesIssue = (issue: Issue, { status, service, exception }: ListFilters<FilterKey>) => {
  const tab = status || "open";
  return (tab === "all" || issue.status === tab) && (!service || matchesListFilter(serviceOf(issue), service)) && (!exception || matchesListFilter(issue.exceptionType, exception));
};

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
} = useRecordList<Issue, FilterKey>({
  rows: issues,
  filterKeys: FILTER_KEYS,
  matches: matchesIssue,
  defaultSort: { key: "lastSeen", direction: "desc" },
  searchFields: (issue) => [issue.exceptionType, issue.message, issue.culprit, issue.service],
  sortValue: (issue, key) => {
    if (key === "count") return issue.count;
    if (key === "firstSeen") return issue.firstSeenAt;
    if (key === "service") return issue.service;
    if (key === "issue") return issue.exceptionType;
    if (key === "status") return issueStatusMeta(issue).label;
    return issue.lastSeenAt;
  },
});

const tab = computed(() => filters.value.status || "open");
const presets: TablePreset[] = [
  {
    id: "open",
    label: "Open",
    icon: CircleIcon,
    description: "Still happening, or not looked at yet.",
    empty: { title: "No open issues", description: "Nothing is failing right now. New errors show up here as they are ingested." },
  },
  {
    id: "resolved",
    label: "Resolved",
    icon: CircleCheckIcon,
    description: "Fixed. A resolved issue reopens by itself if it happens again.",
    empty: { title: "No resolved issues", description: "Resolve an issue once its fix is deployed; it reopens if the error comes back." },
  },
  {
    id: "ignored",
    label: "Ignored",
    icon: EyeOffIcon,
    description: "Still counted, but kept out of the open list.",
    empty: { title: "No ignored issues", description: "Ignore an issue to keep it out of the open list while still counting it." },
  },
  { id: "all", label: "All", icon: ListIcon, description: "Every issue, whatever its status." },
];
const presetCount = (id: string) => (issues.value ? issues.value.filter((issue) => id === "all" || issue.status === id).length : null);
const switchTab = useTabChips<FilterKey>({
  tab: () => tab.value,
  chips: () => {
    const { status: _status, ...chips } = filters.value;
    return chips;
  },
  show: (next, chips) => setFilters({ ...chips, status: next === "open" ? "" : next }),
});
function applyPreset(id: string) {
  switchTab(id);
  clearSelection();
}

const filterProperties = computed<ListFilterProperty[]>(() => [
  {
    key: "service",
    label: "Service",
    icon: ServerIcon,
    plural: "services",
    options: valuesInRows(allRows.value, serviceOf, filters.value.service).map((value) => ({ value, label: value === NO_SERVICE ? "No service" : value })),
  },
  {
    key: "exception",
    label: "Exception",
    icon: TagIcon,
    plural: "exceptions",
    options: valuesInRows(allRows.value, (issue) => issue.exceptionType, filters.value.exception).map((value) => ({ value, label: value })),
  },
]);

const presetOnly = computed((): ListFilters<FilterKey> => (filters.value.status ? { status: filters.value.status } : {}));
const {
  filtersOn,
  counts: filterCounts,
  hiddenCount,
} = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesIssue, cleared: () => presetOnly.value });
function clearFilters() {
  setFilters(presetOnly.value);
}

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: {
    title: "No issues yet",
    description: "Errors show up here as they are ingested: exceptions recorded on spans, logs with exception attributes or an error level, and events with an error field.",
  },
  tab: () => presets.find((preset) => preset.id === tab.value)?.empty,
});

const issueHref = (issue: Issue) => wp(`/issues/${issue.id}`);
function openRow(event: Event, issue: Issue) {
  void navigateTo(issueHref(issue), rowLinkOptions(event));
}
function selectRow(issue: Issue, on: boolean) {
  rowSelection.value = { ...rowSelection.value, [issue.id]: on };
}
const selecting = computed(() => selectedRows.value.length > 0);
// Open and regressed issues keep their status colour; resolved and ignored ones are quieted instead.
const settled = (issue: Issue) => issue.status !== "open";

// Each row's last day, from one query for the issues on this page.
const { trends } = useIssueTrends(() => rows.value.map((issue) => issue.id));
const trendColor = (issue: Issue) => (settled(issue) ? "var(--ui-text-dimmed)" : "var(--ui-error)");
const exploreHref = (issue: Issue) => wp({ path: "/explore", query: { q: encodeExplorerQuery(issueOccurrencesQuery(issue.id, { kind: "relative", ms: 86_400_000 }, "events")) } });

// ---------- status changes, one issue or many ----------

const STATUS_DONE: Record<IssueStatus, string> = { resolved: "resolved", ignored: "ignored", open: "reopened" };

function replaceIssue(next: Issue) {
  if (issues.value) issues.value = issues.value.map((issue) => (issue.id === next.id ? next : issue));
}

async function setStatus(issue: Issue, status: IssueStatus) {
  try {
    replaceIssue(await api.setStatus(issue.id, { version: issue.version, status }));
    toast.add({ title: `Issue ${STATUS_DONE[status]}` });
  } catch (error) {
    const { message, status: code } = getApiError("Loglane could not change the issue.", error);
    toast.add({ title: message, color: "error", actions: code === 409 ? [{ label: "Reload", onClick: () => void load() }] : undefined });
  }
}

const bulkBusy = ref(false);
async function bulkStatus(status: IssueStatus) {
  const targets = selectedRows.value.filter((issue) => issue.status !== status);
  if (!targets.length) {
    clearSelection();
    return;
  }
  bulkBusy.value = true;
  try {
    const results = await Promise.allSettled(targets.map((issue) => api.setStatus(issue.id, { version: issue.version, status })));
    for (const result of results) if (result.status === "fulfilled") replaceIssue(result.value);
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    toast.add({
      title: failedCount ? `${done} of ${targets.length} issues ${STATUS_DONE[status]}` : `${done} ${done === 1 ? "issue" : "issues"} ${STATUS_DONE[status]}`,
      description: failedCount ? `${failedCount} could not be changed. Reload and try again.` : undefined,
      color: failedCount ? "warning" : undefined,
    });
    clearSelection();
  } finally {
    bulkBusy.value = false;
  }
}
const bulkActions = computed(() =>
  tab.value === "open"
    ? [
        { label: "Resolve", icon: CircleCheckIcon, onSelect: () => void bulkStatus("resolved") },
        { label: "Ignore", icon: EyeOffIcon, onSelect: () => void bulkStatus("ignored") },
      ]
    : tab.value === "all"
      ? [
          { label: "Resolve", icon: CircleCheckIcon, onSelect: () => void bulkStatus("resolved") },
          { label: "Ignore", icon: EyeOffIcon, onSelect: () => void bulkStatus("ignored") },
          { label: "Reopen", icon: RotateCcwIcon, onSelect: () => void bulkStatus("open") },
        ]
      : [{ label: "Reopen", icon: RotateCcwIcon, onSelect: () => void bulkStatus("open") }],
);

// "Latest trace" opens in the app's trace panel; back and forward step through the latest traces of the
// issues on this page of the list.
const { openTrace } = useTracePanel();
const latestTrace = (issue: Issue) => (issue.lastTraceId ? { traceId: issue.lastTraceId, at: issue.lastSeenAt } : null);
function openLatestTrace(issue: Issue) {
  const ref = latestTrace(issue);
  if (ref) openTrace(ref, { list: rows.value.flatMap((row) => latestTrace(row) ?? []) });
}

const rowItems = (issue: Issue) => [
  [
    { label: "Open issue", icon: BugIcon, onSelect: () => void navigateTo(issueHref(issue)) },
    { label: "Open occurrences in Explorer", icon: ChartLineIcon, onSelect: () => void navigateTo(exploreHref(issue)) },
    ...(issue.lastTraceId
      ? [
          {
            label: "Latest trace",
            icon: ListTreeIcon,
            onSelect: () => openLatestTrace(issue),
          },
        ]
      : []),
  ],
  issue.status === "open"
    ? [
        { label: "Resolve", icon: CircleCheckIcon, onSelect: () => void setStatus(issue, "resolved") },
        { label: "Ignore", icon: EyeOffIcon, onSelect: () => void setStatus(issue, "ignored") },
      ]
    : [{ label: "Reopen", icon: RotateCcwIcon, onSelect: () => void setStatus(issue, "open") }],
];

const COLUMN_LABELS: Record<string, string> = { issue: "Issue", service: "Service", count: "Events", lastSeen: "Last seen", firstSeen: "First seen", status: "Status" };
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;
const SORT_OPTIONS = ["lastSeen", "count", "firstSeen", "issue", "service", "status"].map((key) => ({ key, label: columnLabel(key) }));
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Issues" description="Errors grouped by type, stack and message, each occurrence linked to its trace." />

    <div v-if="failed && !issues" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search types, messages and culprits"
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
          reload
          :reloading="reloading"
          @preset="applyPreset"
          @filter="setFilter"
          @sort="setSort"
          @refresh="load"
        >
          <template #bulk>
            <BulkActionBar :selected-count="selectedRows.length" :loading="bulkBusy" :deletable="false" :actions="bulkActions" @clear="clearSelection" />
          </template>
        </TableToolbar>
        <FilterBar :properties="filterProperties" :filters="filters" :counts="filterCounts" :base="presetOnly" @update="setFilter" @clear="clearFilters" />
      </ListHeader>

      <div v-if="!empty" class="border-t border-(--ui-border)">
        <template v-if="loading && !rows.length">
          <div v-for="n in 6" :key="n" class="flex items-center gap-3 border-b border-(--ui-border) px-3 py-3.5 sm:px-6"><USkeleton class="h-9 w-full" /></div>
        </template>
        <ListRow
          v-for="issue in rows"
          :key="issue.id"
          :to="issueHref(issue)"
          :label="issueTitle(issue)"
          :icon="issueStatusMeta(issue).icon"
          :icon-class="settled(issue) ? 'text-(--ui-text-dimmed)' : issueStatusMeta(issue).class"
          :selected="!!rowSelection[issue.id]"
          :selecting="selecting"
          :dimmed="settled(issue)"
          :items="rowItems(issue)"
          @open="openRow($event, issue)"
          @select="selectRow(issue, $event)"
        >
          <template #title>
            <span class="shrink-0 font-medium text-(--ui-text-highlighted)"><HighlightedText :text="issue.exceptionType" :query="search" /></span>
            <span v-if="issue.message && issue.message !== issue.exceptionType" class="min-w-0 truncate text-(--ui-text-toned)" :title="issue.message">
              <HighlightedText :text="issue.message" :query="search" />
            </span>
          </template>
          <template #meta>
            <span v-if="issue.service" class="flex shrink-0 items-center gap-1"><Icon :icon="ServerIcon" class="size-3" /><HighlightedText :text="issue.service" :query="search" /></span>
            <span v-if="issue.culprit" class="min-w-0 truncate font-mono text-(--ui-text-dimmed)" :title="issue.culprit">{{ issue.culprit }}</span>
            <span class="shrink-0 text-(--ui-text-dimmed)">first seen <Timestamp :date="issue.firstSeenAt" format="relative" action="First seen" /></span>
          </template>
          <template #aside>
            <ServiceSparkline :values="trends.get(issue.id) ?? []" :color="trendColor(issue)" :width="120" :height="28" :label="`${issueTitle(issue)} over the last day`" />
            <div class="flex w-20 flex-col items-end">
              <span class="font-mono text-sm tabular-nums text-(--ui-text-highlighted)" :title="issue.count.toLocaleString('en')">{{ formatCount(issue.count) }}</span>
              <span class="text-xs text-(--ui-text-dimmed)">{{ issue.count === 1 ? "event" : "events" }}</span>
            </div>
            <span class="w-24 text-right text-xs text-(--ui-text-muted)"><Timestamp :date="issue.lastSeenAt" format="relative" action="Last seen" /></span>
          </template>
        </ListRow>
      </div>

      <ListEmptyState
        v-if="empty"
        :empty="empty"
        :count="hiddenCount"
        :query="search"
        one="issue"
        many="issues"
        :icon="BugIcon"
        class="border-y border-(--ui-border)"
        @clear="clearFilters"
        @clear-search="search = ''"
      />
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="issue" many="issues" @clear="clearFilters" />
      <TablePagination
        v-if="!empty"
        v-model:page="page"
        v-model:per-page="perPage"
        :total-pages="totalPages"
        :total="filteredRows.length"
        one="issue"
        many="issues"
        :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]"
      />
      <p v-if="truncated && page === totalPages" class="py-3 text-xs text-(--ui-text-muted)" :class="TABLE_GUTTER.band">
        Showing the <span class="font-mono tabular-nums">{{ issues?.length.toLocaleString("en-US") }}</span> most recently seen issues. Older ones are left out of this list.
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import IncidentSlideover from "~/components/alerts/IncidentSlideover.vue";
import ListRow from "~/components/lists/ListRow.vue";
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
import { useAlertsApi } from "~/composables/api/alerts";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import { useTabChips } from "~/composables/useTabChips";
import { formatValue, type Incident, incidentStatusMeta, SEVERITY_META } from "~/utils/alerts-types";
import { getApiError } from "~/utils/api-types";
import {
  AlertCircleIcon,
  ArrowExpand01Icon,
  BellIcon,
  CircleCheckIcon,
  EyeIcon,
  HeartPulseIcon,
  ListIcon,
  PanelRightOpenIcon,
  PlusIcon,
  SirenIcon,
  TriangleAlertIcon,
} from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter } from "~/utils/list-filters";
import { rowLinkOptions, TABLE_GUTTER } from "~/utils/table-rows";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Incidents · Loglane" });

const api = useAlertsApi();
const toast = useToast();

// The preset tab is the `status` URL key, as before: none for open incidents, `resolved` or `all`. The API
// lists each status on its own (200 at most), so switching tabs loads again.
const FILTER_KEYS = ["status", "severity", "source"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
type Tab = "open" | "resolved" | "all";

const incidents = ref<Incident[] | null>(null);
const failed = ref<string | null>(null);
const reloading = ref(false);

// An open incident is either waiting for someone or acknowledged; the filter tells them apart.
const stateOf = (incident: Incident) => (incident.status === "resolved" ? "resolved" : incident.acknowledgedAt ? "acknowledged" : "open");

const matchesIncident = (incident: Incident, { status, severity, source }: ListFilters<FilterKey>) =>
  (status === "all" || (status === "resolved" ? incident.status === "resolved" : incident.status === "open")) &&
  (!severity || matchesListFilter(incident.severity, severity)) &&
  (!source || matchesListFilter(incident.sourceKind, source));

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
} = useRecordList<Incident, FilterKey>({
  rows: incidents,
  filterKeys: FILTER_KEYS,
  defaultSort: { key: "opened", direction: "desc" },
  matches: matchesIncident,
  searchFields: (incident) => [incident.title, incident.groupLabel],
  sortValue: (incident, key) => {
    if (key === "title") return incident.title;
    if (key === "severity") return incident.severity === "critical" ? 1 : 0;
    if (key === "state") return stateOf(incident);
    if (key === "source") return incident.sourceKind === "heartbeat" ? "Heartbeat" : "Alert rule";
    if (key === "value") return incident.sourceKind === "rule" ? incident.lastValue : null;
    if (key === "resolved") return incident.resolvedAt;
    return incident.openedAt;
  },
});

const tab = computed<Tab>(() => (filters.value.status === "resolved" || filters.value.status === "all" ? filters.value.status : "open"));

let loadId = 0;
async function load() {
  const id = ++loadId;
  reloading.value = true;
  try {
    const result = await api.incidents.list(tab.value === "all" ? { limit: 200 } : { status: tab.value, limit: 200 });
    if (id !== loadId) return;
    incidents.value = result;
    failed.value = null;
  } catch (error) {
    if (id !== loadId) return;
    failed.value = getApiError("Loglane could not load the incidents.", error).message;
    if (incidents.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    if (id === loadId) reloading.value = false;
  }
}

watch(tab, () => {
  incidents.value = null;
  void load();
});

// Incidents change on the minute; refresh while the page is open.
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void load();
  timer = setInterval(() => {
    now.value = new Date();
    void load();
  }, 30_000);
});
onBeforeUnmount(() => clearInterval(timer));

const presets: TablePreset[] = [
  {
    id: "open",
    label: "Open",
    icon: SirenIcon,
    description: "Incidents still firing, acknowledged or not.",
    empty: { title: "Nothing is firing", description: "Incidents open here when an alert rule breaches or a heartbeat misses a ping." },
  },
  { id: "resolved", label: "Resolved", icon: CircleCheckIcon, description: "Incidents that are over." },
  { id: "all", label: "All", icon: ListIcon, description: "Every incident, open or resolved." },
];
const presetCount = (id: string) => (id === tab.value && incidents.value ? filteredRows.value.length : null);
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
    key: "severity",
    label: "Severity",
    icon: TriangleAlertIcon,
    plural: "severities",
    options: [
      { value: "critical", label: "Critical" },
      { value: "warning", label: "Warning" },
    ],
  },
  {
    key: "source",
    label: "Source",
    icon: BellIcon,
    plural: "sources",
    options: [
      { value: "rule", label: "Alert rule" },
      { value: "heartbeat", label: "Heartbeat" },
    ],
  },
]);

const presetOnly = computed((): ListFilters<FilterKey> => (filters.value.status ? { status: filters.value.status } : {}));
const {
  filtersOn,
  counts: filterCounts,
  hiddenCount,
} = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesIncident, cleared: () => presetOnly.value });
function clearFilters() {
  setFilters(presetOnly.value);
}

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: { title: "No incidents yet", description: "They open when an alert rule breaches or a heartbeat misses a ping." },
  tab: () => presets.find((preset) => preset.id === tab.value)?.empty,
});

const href = (incident: Incident) => wp(`/alerts/incidents/${incident.id}`);
const sourceHref = (incident: Incident) => wp(incident.sourceKind === "rule" ? `/settings/alert-rules/${incident.sourceId}` : "/settings/heartbeats");
// An incident opens in the incident panel over the list; cmd, ctrl or shift click opens its page in a new tab.
const openId = ref<string | null>(null);
function openRow(event: Event, incident: Incident) {
  const newTab = rowLinkOptions(event);
  if (newTab) void navigateTo(href(incident), newTab);
  else openId.value = incident.id;
}
function selectRow(incident: Incident, on: boolean) {
  rowSelection.value = { ...rowSelection.value, [incident.id]: on };
}
const selecting = computed(() => selectedRows.value.length > 0);

// An open incident leads with its severity; a resolved one with a quiet check, and the row dims.
const leadIcon = (incident: Incident) => (incident.status === "resolved" ? incidentStatusMeta(incident).icon : SEVERITY_META[incident.severity].icon);
const leadClass = (incident: Incident) => (incident.status === "resolved" ? "text-(--ui-text-dimmed)" : SEVERITY_META[incident.severity].class);

// How long it has been open, or how long it lasted: "45m", "11h", "3d".
// Moves with the page's 30-second refresh.
const now = ref(new Date());
function elapsed(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}
const duration = (incident: Incident) => elapsed((incident.resolvedAt ?? now.value.getTime()) - incident.openedAt);
// A rule's last value against its threshold, as a bar that fills past the line when it breaches.
const breach = (incident: Incident) => {
  if (incident.sourceKind !== "rule" || incident.lastValue === null || incident.threshold === null || incident.threshold === 0) return null;
  return Math.min(1, Math.abs(incident.lastValue) / (Math.abs(incident.threshold) * 2));
};

// With the default order (newest first), open incidents come first, then the rest under the day they opened.
const DAY = new Intl.DateTimeFormat("en", { weekday: "long", month: "short", day: "numeric" });
function dayLabel(ms: number): string {
  const day = new Date(ms).toDateString();
  const today = new Date(now.value);
  if (day === today.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (day === today.toDateString()) return "Yesterday";
  return DAY.format(ms);
}
const sections = computed(() => {
  const byOpened = !customSort.value || sort.value.key === "opened";
  if (!byOpened || tab.value === "open") return [{ label: null as string | null, incidents: rows.value }];
  const open = rows.value.filter((incident) => incident.status === "open");
  const out: Array<{ label: string | null; incidents: Incident[] }> = open.length ? [{ label: "Open", incidents: open }] : [];
  for (const incident of rows.value.filter((entry) => entry.status !== "open")) {
    const label = dayLabel(incident.openedAt);
    const last = out.at(-1);
    if (last && last.label === label) last.incidents.push(incident);
    else out.push({ label, incidents: [incident] });
  }
  return out;
});

// An acknowledged or resolved incident replaces its row; one resolved under the Open tab leaves it.
function replace(next: Incident) {
  if (!incidents.value) return;
  incidents.value =
    tab.value === "open" && next.status !== "open"
      ? incidents.value.filter((incident) => incident.id !== next.id)
      : incidents.value.map((incident) => (incident.id === next.id ? next : incident));
}

async function act(incident: Incident, kind: "ack" | "resolve") {
  try {
    replace(kind === "ack" ? await api.incidents.acknowledge(incident.id) : await api.incidents.resolve(incident.id));
    if (kind === "resolve") toast.add({ title: "Incident resolved", description: "If it is still breaching, it stays quiet until it is healthy once." });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not update the incident.", error).message, color: "error" });
  }
}

// Acknowledge and resolve many at once: every request runs, then one toast says how many went through.
const bulkBusy = ref(false);
async function bulkAct(kind: "ack" | "resolve") {
  const targets = selectedRows.value.filter((incident) => incident.status === "open" && (kind === "resolve" || !incident.acknowledgedAt));
  if (!targets.length) {
    toast.add({ title: kind === "ack" ? "Nothing to acknowledge in the selection" : "Nothing to resolve in the selection" });
    return;
  }
  bulkBusy.value = true;
  try {
    const results = await Promise.allSettled(targets.map((incident) => (kind === "ack" ? api.incidents.acknowledge(incident.id) : api.incidents.resolve(incident.id))));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    const verb = kind === "ack" ? "Acknowledged" : "Resolved";
    toast.add({
      title: failedCount ? `${verb} ${done} of ${targets.length} incidents` : `${verb} ${done} ${done === 1 ? "incident" : "incidents"}`,
      description: failedCount ? `${failedCount} could not be updated.` : undefined,
      color: failedCount ? "warning" : undefined,
    });
    clearSelection();
    await load();
  } finally {
    bulkBusy.value = false;
  }
}
const bulkActions = [
  { label: "Acknowledge", icon: EyeIcon, onSelect: () => void bulkAct("ack") },
  { label: "Resolve", icon: CircleCheckIcon, onSelect: () => void bulkAct("resolve") },
];

const rowItems = (incident: Incident) => [
  [
    { label: "Open", icon: PanelRightOpenIcon, onSelect: () => (openId.value = incident.id) },
    { label: "Open full page", icon: ArrowExpand01Icon, onSelect: () => void navigateTo(href(incident)) },
    {
      label: incident.sourceKind === "rule" ? "Open the rule" : "Open heartbeats",
      icon: incident.sourceKind === "rule" ? BellIcon : HeartPulseIcon,
      onSelect: () => void navigateTo(sourceHref(incident)),
    },
  ],
  ...(incident.status === "open"
    ? [
        [
          ...(incident.acknowledgedAt ? [] : [{ label: "Acknowledge", icon: EyeIcon, onSelect: () => void act(incident, "ack") }]),
          { label: "Resolve", icon: CircleCheckIcon, onSelect: () => void act(incident, "resolve") },
        ],
      ]
    : []),
];

const SORT_LABELS: Record<string, string> = {
  title: "Incident",
  state: "Status",
  severity: "Severity",
  source: "Source",
  value: "Last value",
  opened: "Opened",
  resolved: "Resolved",
};
const SORT_OPTIONS = Object.entries(SORT_LABELS).map(([key, label]) => ({ key, label }));
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Incidents" description="Opened by alert rules that breach and heartbeats that miss a ping, open until resolved.">
      <template #actions>
        <Button size="sm" as-child><NuxtLink :to="wp({ path: '/settings/alert-rules', query: { new: '1' } })"><Icon :icon="PlusIcon" />New rule</NuxtLink></Button>
      </template>
    </PageHeader>

    <div v-if="failed && !incidents" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search incidents"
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
          <div v-for="n in 4" :key="n" class="border-b border-(--ui-border) px-3 py-3.5 sm:px-6"><USkeleton class="h-9 w-full" /></div>
        </template>
        <section v-for="section in sections" :key="section.label ?? 'all'" :aria-label="section.label ?? undefined">
          <h2 v-if="section.label" class="border-b border-(--ui-border) bg-(--ui-bg-muted) px-3 py-1.5 text-xs font-medium text-(--ui-text-muted) sm:px-6">{{ section.label }}</h2>
          <ListRow
            v-for="incident in section.incidents"
            :key="incident.id"
            :to="href(incident)"
            :label="incident.title"
            :icon="leadIcon(incident)"
            :icon-class="leadClass(incident)"
            :selected="!!rowSelection[incident.id]"
            :selecting="selecting"
            :dimmed="incident.status === 'resolved'"
            :items="rowItems(incident)"
            @open="openRow($event, incident)"
            @select="selectRow(incident, $event)"
          >
            <template #title>
              <span class="min-w-0 shrink-0 truncate font-medium text-(--ui-text-highlighted)"><HighlightedText :text="incident.title" :query="search" /></span>
              <span v-if="incident.groupLabel" class="min-w-0 truncate font-mono text-xs text-(--ui-text-muted)"><HighlightedText :text="incident.groupLabel" :query="search" /></span>
            </template>
            <template #meta>
              <span class="flex shrink-0 items-center gap-1"><Icon :icon="incident.sourceKind === 'heartbeat' ? HeartPulseIcon : BellIcon" class="size-3" />{{ incident.sourceKind === "heartbeat" ? "Heartbeat" : "Alert rule" }}</span>
              <span v-if="incident.status === 'open' && incident.acknowledgedAt" class="flex shrink-0 items-center gap-1 text-(--ui-warning)"><Icon :icon="EyeIcon" class="size-3" />Acknowledged</span>
              <span class="shrink-0 text-(--ui-text-dimmed)">opened <Timestamp :date="incident.openedAt" format="relative" action="Opened" /></span>
            </template>
            <template #aside>
              <div v-if="breach(incident) !== null" class="flex w-32 flex-col items-end gap-1" :title="`Last value ${formatValue(incident.lastValue)}, threshold ${formatValue(incident.threshold)}`">
                <span class="font-mono text-xs tabular-nums text-(--ui-text-highlighted)">{{ formatValue(incident.lastValue) }}<span class="text-(--ui-text-dimmed)"> / {{ formatValue(incident.threshold) }}</span></span>
                <span class="relative h-1 w-full overflow-hidden rounded-full bg-(--ui-bg-accented)" aria-hidden="true">
                  <span class="block h-full rounded-full" :class="incident.status === 'resolved' ? 'bg-(--ui-text-dimmed)' : 'bg-(--ui-error)'" :style="{ width: `${(breach(incident) ?? 0) * 100}%` }" />
                  <span class="absolute inset-y-0 left-1/2 w-px bg-(--ui-text-muted)" />
                </span>
              </div>
              <div class="flex w-24 flex-col items-end">
                <span class="font-mono text-sm tabular-nums" :class="incident.status === 'open' ? 'text-(--ui-text-highlighted)' : 'text-(--ui-text-muted)'">{{ duration(incident) }}</span>
                <span class="text-xs text-(--ui-text-dimmed)">{{ incident.status === "open" ? "open" : "lasted" }}</span>
              </div>
            </template>
          </ListRow>
        </section>
      </div>

      <ListEmptyState v-if="empty" :empty="empty" :count="hiddenCount" :query="search" one="incident" many="incidents" :icon="SirenIcon" class="border-y border-(--ui-border)" @clear="clearFilters" @clear-search="search = ''" />
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="incident" many="incidents" @clear="clearFilters" />
      <IncidentSlideover v-model:id="openId" :list="filteredRows" @changed="replace" />
      <TablePagination v-if="!empty" v-model:page="page" v-model:per-page="perPage" :total-pages="totalPages" :total="filteredRows.length" one="incident" many="incidents" :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]" />
    </template>
  </div>
</template>

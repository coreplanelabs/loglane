<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import type { DropdownMenuItem, TableColumn, TableRow } from "@nuxt/ui";
import { useLocalStorage } from "@vueuse/core";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import HeartbeatModal from "~/components/alerts/HeartbeatModal.vue";
import ResizableSlideover from "~/components/ResizableSlideover.vue";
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
import { type Destination, formatSeconds, type Heartbeat, type HeartbeatDraft, HEARTBEAT_STATUS_META, heartbeatExamples } from "~/utils/alerts-types";
import { getApiError } from "~/utils/api-types";
import { ActivityIcon, AlertCircleIcon, CircleIcon, CircleXIcon, CopyIcon, HeartPulseIcon, ListIcon, PencilIcon, PlusIcon, TerminalIcon, TrashIcon } from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter } from "~/utils/list-filters";
import { siblingIds } from "~/utils/panel-links";
import { STATUS_TONE } from "~/utils/status-text";
import { selectionColumn } from "~/utils/table-selection";
import { listSorting, sortHeader } from "~/utils/table-sort";
import { LIST_TABLE_UI, ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON, ROW_NAME_LINK, TABLE_GUTTER } from "~/utils/table-rows";

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Heartbeats · Loglane" });

const api = useAlertsApi();
const toast = useToast();

const heartbeats = ref<Heartbeat[] | null>(null);
const destinations = ref<Destination[] | null>(null);
const failed = ref<string | null>(null);
const reloading = ref(false);

async function load() {
  reloading.value = true;
  try {
    heartbeats.value = await api.heartbeats.list();
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the heartbeats.", error).message;
    if (heartbeats.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    reloading.value = false;
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void load();
  api.destinations
    .list()
    .then((result) => {
      destinations.value = result.destinations;
    })
    .catch(() => {
      destinations.value = [];
    });
  timer = setInterval(() => void load(), 30_000);
});
onBeforeUnmount(() => clearInterval(timer));

// A disabled heartbeat is not checked, so its own status says nothing; the list calls it disabled.
type HeartbeatState = Heartbeat["status"] | "disabled";
const stateOf = (heartbeat: Heartbeat): HeartbeatState => (heartbeat.enabled ? heartbeat.status : "disabled");
const DISABLED_META = { label: "Disabled", hint: "This heartbeat is disabled.", icon: "i-lucide-circle-pause", class: STATUS_TONE.dimmed };
const stateMeta = (heartbeat: Heartbeat) => (heartbeat.enabled ? HEARTBEAT_STATUS_META[heartbeat.status] : DISABLED_META);
const STATE_ORDER: Record<HeartbeatState, number> = { down: 0, pending: 1, up: 2, disabled: 3 };

const FILTER_KEYS = ["tab", "state"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const matchesHeartbeat = (heartbeat: Heartbeat, { tab, state }: ListFilters<FilterKey>) =>
  (tab !== "down" || stateOf(heartbeat) === "down") && (!state || matchesListFilter(stateOf(heartbeat), state));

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
} = useRecordList<Heartbeat, FilterKey>({
  rows: heartbeats,
  filterKeys: FILTER_KEYS,
  defaultSort: { key: "name", direction: "asc" },
  matches: matchesHeartbeat,
  searchFields: (heartbeat) => [heartbeat.name],
  sortValue: (heartbeat, key) => {
    if (key === "state") return STATE_ORDER[stateOf(heartbeat)];
    if (key === "interval") return heartbeat.intervalSeconds;
    if (key === "ping") return heartbeat.lastPingAt;
    if (key === "failure") return heartbeat.lastFailAt;
    if (key === "created") return heartbeat.createdAt;
    return heartbeat.name;
  },
});

const tab = computed(() => filters.value.tab ?? "all");
const presets: TablePreset[] = [
  { id: "all", label: "All", icon: ListIcon, description: "Every heartbeat." },
  {
    id: "down",
    label: "Down",
    icon: CircleXIcon,
    description: "Heartbeats that missed a ping or reported a failure.",
    empty: { title: "Nothing is down", description: "Every heartbeat is pinging on time." },
  },
];
const presetCount = (id: string) => (heartbeats.value ? heartbeats.value.filter((heartbeat) => matchesHeartbeat(heartbeat, id === "all" ? {} : { tab: id })).length : null);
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
    key: "state",
    label: "Status",
    icon: ActivityIcon,
    plural: "statuses",
    options: [
      { value: "up", label: "Up" },
      { value: "down", label: "Down" },
      { value: "pending", label: "Waiting" },
      { value: "disabled", label: "Disabled" },
    ],
  },
]);
const presetOnly = computed((): ListFilters<FilterKey> => (filters.value.tab ? { tab: filters.value.tab } : {}));
const {
  filtersOn,
  counts: filterCounts,
  hiddenCount,
} = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesHeartbeat, cleared: () => presetOnly.value });
function clearFilters() {
  setFilters(presetOnly.value);
}

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: { title: "No heartbeats yet", description: "Create one for a cron job or a backup, then have it call its URL each time it runs. You hear about it when it stops." },
  tab: () => presets.find((preset) => preset.id === tab.value)?.empty,
});

// ---------- the setup panel ----------

// A row opens its heartbeat in the right-hand panel: the ping URL and the commands to call it.
const shownId = ref<string | null>(null);
const shown = computed(() => (shownId.value ? (heartbeats.value?.find((heartbeat) => heartbeat.id === shownId.value) ?? null) : null));
const panelOpen = computed({
  get: () => shown.value !== null,
  set: (open: boolean) => {
    if (!open) shownId.value = null;
  },
});
const neighbours = computed(() => siblingIds(filteredRows.value, shownId.value ?? undefined, (heartbeat) => heartbeat.id));
function openRow(_event: Event, row: TableRow<Heartbeat>) {
  shownId.value = row.original.id;
}
const panelMenu = computed<DropdownMenuItem[][]>(() => (shown.value ? rowItems(shown.value) : []));

// ---------- create, edit, delete ----------

const editing = ref<Heartbeat | null>(null);
const modalOpen = ref(false);
const busy = ref(false);
function openCreate() {
  editing.value = null;
  modalOpen.value = true;
}
function openEdit(heartbeat: Heartbeat) {
  editing.value = heartbeat;
  modalOpen.value = true;
}

async function submit(draft: HeartbeatDraft) {
  busy.value = true;
  try {
    if (editing.value) await api.heartbeats.update(editing.value.id, { ...draft, version: editing.value.version });
    else {
      const created = await api.heartbeats.create(draft);
      // A new heartbeat opens on its setup, since its URL is the next thing to copy.
      shownId.value = created.id;
    }
    modalOpen.value = false;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not save the heartbeat.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

async function setEnabled(heartbeat: Heartbeat, enabled: boolean) {
  try {
    await api.heartbeats.update(heartbeat.id, { enabled, version: heartbeat.version });
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not change the heartbeat.", error).message, color: "error" });
  }
}

const deleting = ref<Heartbeat | null>(null);
const deleteOpen = computed({
  get: () => deleting.value !== null,
  set: (value) => {
    if (!value) deleting.value = null;
  },
});
const deleteBusy = ref(false);
async function remove() {
  if (!deleting.value) return;
  deleteBusy.value = true;
  try {
    await api.heartbeats.remove(deleting.value.id);
    if (shownId.value === deleting.value.id) shownId.value = null;
    deleting.value = null;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete the heartbeat.", error).message, color: "error" });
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
    const results = await Promise.allSettled(targets.map((heartbeat) => api.heartbeats.remove(heartbeat.id)));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    toast.add({
      title: failedCount ? `Deleted ${done} of ${targets.length} heartbeats` : `Deleted ${done} ${done === 1 ? "heartbeat" : "heartbeats"}`,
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

async function copy(text: string, what: string) {
  await navigator.clipboard.writeText(text);
  toast.add({ title: `${what} copied` });
}

// ---------- table ----------

function rowItems(heartbeat: Heartbeat): DropdownMenuItem[][] {
  return [
    [
      { label: "Copy ping URL", icon: CopyIcon, onSelect: () => void copy(heartbeat.pingUrl, "Ping URL") },
      { label: "Show setup", icon: TerminalIcon, onSelect: () => (shownId.value = heartbeat.id) },
      { label: "Edit…", icon: PencilIcon, onSelect: () => openEdit(heartbeat) },
      { label: heartbeat.enabled ? "Disable" : "Enable", icon: CircleIcon, onSelect: () => void setEnabled(heartbeat, !heartbeat.enabled) },
    ],
    [{ label: "Delete…", icon: TrashIcon, color: "error" as const, onSelect: () => (deleting.value = heartbeat) }],
  ];
}

const UDropdownMenu = resolveComponent("UDropdownMenu");
const muted = (child: ReturnType<typeof h> | string) => h("span", { class: "text-(--ui-text-muted)" }, child);
const dimmed = (text: string) => h("span", { class: "text-(--ui-text-dimmed)" }, text);

const COLUMN_LABELS: Record<string, string> = { name: "Name", state: "Status", interval: "Expected every", ping: "Last ping", failure: "Last failure", created: "Created" };
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;

const columns: TableColumn<Heartbeat>[] = [
  selectionColumn<Heartbeat>(),
  {
    id: "name",
    header: sortHeader("Name"),
    enableHiding: false,
    meta: { class: { td: "max-w-[24rem]" } },
    cell: ({ row }) =>
      h(
        "button",
        {
          type: "button",
          class: `${ROW_NAME_LINK} block max-w-full truncate text-left`,
          onClick: (event: Event) => {
            event.stopPropagation();
            shownId.value = row.original.id;
          },
        },
        h(HighlightedText, { text: row.original.name, query: search.value }),
      ),
  },
  {
    id: "state",
    header: sortHeader("Status"),
    cell: ({ row }) =>
      h("span", { class: "inline-flex items-center gap-2" }, [
        h(StatusText, { meta: stateMeta(row.original) }),
        !row.original.enabled && row.original.disabledAt
          ? h(Timestamp, { date: row.original.disabledAt, format: "relative", action: "Disabled", class: "text-xs text-(--ui-text-dimmed)" })
          : null,
      ]),
  },
  {
    id: "interval",
    header: sortHeader("Expected every"),
    cell: ({ row }) =>
      h("span", { class: "font-mono text-xs tabular-nums" }, [
        h(Quantity, { text: formatSeconds(row.original.intervalSeconds) }),
        row.original.graceSeconds ? h("span", { class: "text-(--ui-text-muted)" }, ` + ${formatSeconds(row.original.graceSeconds)} grace`) : null,
      ]),
  },
  {
    id: "ping",
    header: sortHeader("Last ping"),
    cell: ({ row }) => (row.original.lastPingAt ? muted(h(Timestamp, { date: row.original.lastPingAt, format: "relative", action: "Last ping" })) : dimmed("No ping yet")),
  },
  {
    id: "failure",
    header: sortHeader("Last failure"),
    cell: ({ row }) =>
      row.original.lastFailAt
        ? h(
            "span",
            { class: row.original.status === "down" ? "text-(--ui-error)" : "text-(--ui-text-muted)" },
            h(Timestamp, { date: row.original.lastFailAt, format: "relative", action: "Reported a failure" }),
          )
        : dimmed("-"),
  },
  { id: "created", header: sortHeader("Created"), cell: ({ row }) => muted(h(Timestamp, { date: row.original.createdAt, format: "relative", action: "Created" })) },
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
const SORT_OPTIONS = ["name", "state", "interval", "ping", "failure", "created"].map((key) => ({ key, label: columnLabel(key) }));
const columnPinning = ref({ left: ["select"], right: ["actions"] });
const columnVisibility = useLocalStorage<Record<string, boolean>>("loglane.heartbeats.columns", { created: false });
const table = useTemplateRef("table");
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Heartbeats" description="Monitors for cron jobs and other scheduled tasks that ping when they run.">
      <template #actions>
        <Button size="sm" @click="openCreate"><Icon :icon="PlusIcon" />New heartbeat</Button>
      </template>
    </PageHeader>

    <div v-if="failed && !heartbeats" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search heartbeats"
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
        :get-row-id="(row: Heartbeat) => row.id"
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

      <ListEmptyState v-if="empty" :empty="empty" :count="hiddenCount" :query="search" one="heartbeat" many="heartbeats" :icon="HeartPulseIcon" class="border-y border-(--ui-border)" @clear="clearFilters" @clear-search="search = ''">
        <Button size="sm" variant="secondary" @click="openCreate"><Icon :icon="PlusIcon" />New heartbeat</Button>
      </ListEmptyState>
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="heartbeat" many="heartbeats" @clear="clearFilters" />
      <TablePagination v-if="!empty" v-model:page="page" v-model:per-page="perPage" :total-pages="totalPages" :total="filteredRows.length" one="heartbeat" many="heartbeats" :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]" />
    </template>

    <ResizableSlideover
      v-model:open="panelOpen"
      storage-key="heartbeat"
      :title="shown?.name ?? 'Heartbeat'"
      :default-width="560"
      :can-previous="!!neighbours.previous"
      :can-next="!!neighbours.next"
      previous-label="Previous heartbeat"
      next-label="Next heartbeat"
      :menu="panelMenu"
      @previous="shownId = neighbours.previous"
      @next="shownId = neighbours.next"
    >
      <div v-if="shown" class="flex flex-col divide-y divide-(--ui-border)">
        <dl class="grid grid-cols-2 gap-x-6 gap-y-3 px-4 py-4 text-sm sm:px-5">
          <div>
            <dt class="text-xs text-(--ui-text-muted)">Status</dt>
            <dd class="mt-1"><StatusText :meta="stateMeta(shown)" /></dd>
          </div>
          <div>
            <dt class="text-xs text-(--ui-text-muted)">Expected every</dt>
            <dd class="mt-1 font-mono text-xs tabular-nums">
              <Quantity :text="formatSeconds(shown.intervalSeconds)" /><template v-if="shown.graceSeconds"> + <Quantity :text="formatSeconds(shown.graceSeconds)" /> grace</template>
            </dd>
          </div>
          <div>
            <dt class="text-xs text-(--ui-text-muted)">Last ping</dt>
            <dd class="mt-1 text-xs">
              <Timestamp v-if="shown.lastPingAt" :date="shown.lastPingAt" format="relative" action="Last ping" />
              <span v-else class="text-(--ui-text-dimmed)">No ping yet</span>
            </dd>
          </div>
          <div v-if="shown.lastFailAt">
            <dt class="text-xs text-(--ui-text-muted)">Last failure</dt>
            <dd class="mt-1 text-xs"><Timestamp :date="shown.lastFailAt" format="relative" action="Reported a failure" /></dd>
          </div>
        </dl>
        <section class="flex flex-col gap-3 px-4 py-4 sm:px-5" aria-label="Ping URL">
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-medium text-(--ui-text-muted)">Ping URL (GET or POST)</span>
              <Button variant="ghost" size="icon-xs" aria-label="Copy ping URL" @click="copy(shown.pingUrl, 'Ping URL')"><Icon :icon="CopyIcon" /></Button>
            </div>
            <code class="rounded-md bg-(--ui-bg-muted) px-3 py-2 font-mono text-xs break-all">{{ shown.pingUrl }}</code>
          </div>
          <div v-for="example in heartbeatExamples(shown.pingUrl)" :key="example.label" class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-medium text-(--ui-text-muted)">{{ example.label }}</span>
              <Button variant="ghost" size="icon-xs" aria-label="Copy command" @click="copy(example.code, 'Command')"><Icon :icon="CopyIcon" /></Button>
            </div>
            <code class="rounded-md bg-(--ui-bg-muted) px-3 py-2 font-mono text-xs break-all">{{ example.code }}</code>
          </div>
          <p class="text-xs text-(--ui-text-muted)">Keep the URL private: anyone with it can ping this monitor.</p>
        </section>
      </div>
    </ResizableSlideover>

    <HeartbeatModal v-model:open="modalOpen" :heartbeat="editing" :destinations="destinations" :busy="busy" @submit="submit" />
    <ConfirmModal
      v-model:open="deleteOpen"
      :title="`Delete “${deleting?.name ?? ''}”?`"
      description="Pings to its URL stop being recorded, and its open incident is resolved."
      confirm-label="Delete heartbeat"
      :busy="deleteBusy"
      @confirm="remove"
    />
    <BulkDeleteModal
      v-model="bulkOpen"
      :count="selectedRows.length"
      one="heartbeat"
      many="heartbeats"
      :loading="bulkDeleting"
      detail="Pings to their URLs stop being recorded, and their open incidents are resolved. This cannot be undone."
      @confirm="bulkDelete"
    />
  </div>
</template>

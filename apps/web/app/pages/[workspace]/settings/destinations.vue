<script setup lang="ts">
import type { TableColumn, TableRow } from "@nuxt/ui";
import { useLocalStorage } from "@vueuse/core";
import EnableEmailModal from "~/components/alerts/EnableEmailModal.vue";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import DestinationModal from "~/components/alerts/DestinationModal.vue";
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
import { useAlertsApi } from "~/composables/api/alerts";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import {
  type Destination,
  type DestinationEdit,
  type DestinationInput,
  type DestinationTestResult,
  DESTINATION_TYPE_ICONS,
  DESTINATION_TYPE_LABELS,
  DESTINATION_TYPES,
  type EmailCapability,
} from "~/utils/alerts-types";
import { getApiError } from "~/utils/api-types";
import { AlertCircleIcon, BellIcon, CircleIcon, CopyIcon, InfoIcon, MegaphoneIcon, PencilIcon, PlusIcon, SentIcon, TrashIcon } from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter } from "~/utils/list-filters";
import { selectionColumn } from "~/utils/table-selection";
import { listSorting, sortHeader } from "~/utils/table-sort";
import { LIST_TABLE_UI, ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON, ROW_NAME_LINK, TABLE_GUTTER } from "~/utils/table-rows";

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Destinations · Loglane" });

const enableEmailOpen = ref(false);
// `?enable=email` (from the new-destination modal) opens the email setup, then leaves the URL clean.
const route = useRoute();
watch(
  () => route.query.enable,
  (value) => {
    if (value !== "email") return;
    enableEmailOpen.value = true;
    void navigateTo({ query: { ...route.query, enable: undefined } }, { replace: true });
  },
  { immediate: true },
);

const api = useAlertsApi();
const toast = useToast();

const destinations = ref<Destination[] | null>(null);
const email = ref<EmailCapability | null>(null);
const failed = ref<string | null>(null);
const reloading = ref(false);

async function load() {
  reloading.value = true;
  try {
    const result = await api.destinations.list();
    destinations.value = result.destinations;
    email.value = result.email;
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the destinations.", error).message;
    if (destinations.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    reloading.value = false;
  }
}
onMounted(load);

const where = (destination: Destination) => (destination.type === "email" ? (destination.config.to ?? []).join(", ") : (destination.config.urlHost ?? ""));
const stateOf = (destination: Destination) => (destination.enabled ? "enabled" : "disabled");
const deliveryOf = (destination: Destination) => (!destination.lastDeliveryAt ? "never" : destination.lastDeliveryError ? "failed" : "ok");

const FILTER_KEYS = ["type", "state", "delivery"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const matchesDestination = (destination: Destination, { type, state, delivery }: ListFilters<FilterKey>) =>
  (!type || matchesListFilter(destination.type, type)) &&
  (!state || matchesListFilter(stateOf(destination), state)) &&
  (!delivery || matchesListFilter(deliveryOf(destination), delivery));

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
} = useRecordList<Destination, FilterKey>({
  rows: destinations,
  filterKeys: FILTER_KEYS,
  defaultSort: { key: "name", direction: "asc" },
  matches: matchesDestination,
  searchFields: (destination) => [destination.name, where(destination)],
  sortValue: (destination, key) => {
    if (key === "type") return DESTINATION_TYPE_LABELS[destination.type];
    if (key === "target") return where(destination);
    if (key === "state") return stateOf(destination);
    if (key === "delivery") return destination.lastDeliveryAt;
    if (key === "created") return destination.createdAt;
    return destination.name;
  },
});

const filterProperties = computed<ListFilterProperty[]>(() => [
  {
    key: "type",
    label: "Type",
    icon: BellIcon,
    plural: "types",
    options: DESTINATION_TYPES.filter((type) => allRows.value.some((destination) => destination.type === type) || filters.value.type?.includes(type)).map((type) => ({
      value: type,
      label: DESTINATION_TYPE_LABELS[type],
      icon: DESTINATION_TYPE_ICONS[type],
    })),
  },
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
    key: "delivery",
    label: "Last delivery",
    icon: SentIcon,
    plural: "results",
    options: [
      { value: "ok", label: "Delivered" },
      { value: "failed", label: "Failed" },
      { value: "never", label: "Never sent" },
    ],
  },
]);
const { filtersOn, counts: filterCounts, hiddenCount } = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesDestination });
function clearFilters() {
  setFilters({});
}

const empty = useListEmpty({
  allRows,
  rows,
  loading,
  query: search,
  filtersOn,
  none: { title: "No destinations yet", description: "Add a webhook, a Slack or Discord channel, or an email address, then pick it on a rule or heartbeat." },
});

// ---------- create, edit, test ----------

const editing = ref<Destination | null>(null);
const modalOpen = ref(false);
const busy = ref(false);
function openCreate() {
  editing.value = null;
  modalOpen.value = true;
}
function openEdit(destination: Destination) {
  editing.value = destination;
  modalOpen.value = true;
}
function openRow(_event: Event, row: TableRow<Destination>) {
  openEdit(row.original);
}

// Shown once, right after a webhook is created.
const signingSecret = ref<string | null>(null);

async function create(input: DestinationInput) {
  busy.value = true;
  try {
    const result = await api.destinations.create(input);
    modalOpen.value = false;
    signingSecret.value = result.signingSecret;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not create the destination.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

async function update(id: string, edit: DestinationEdit) {
  busy.value = true;
  try {
    await api.destinations.update(id, edit);
    modalOpen.value = false;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not save the destination.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

async function setEnabled(destination: Destination, enabled: boolean) {
  try {
    await api.destinations.update(destination.id, { version: destination.version, enabled });
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not change the destination.", error).message, color: "error" });
  }
}

// A test says how it went in a toast; the list's last delivery follows on the reload.
const testing = ref<Set<string>>(new Set());
const resultText = (result: DestinationTestResult) =>
  result.ok
    ? `Sent${result.status ? ` (HTTP ${result.status})` : ""}`
    : `Failed${result.attempts > 1 ? ` after ${result.attempts} tries` : ""}: ${result.error ?? "unknown error"}`;
async function test(destination: Destination) {
  testing.value = new Set(testing.value).add(destination.id);
  try {
    const result = await api.destinations.test(destination.id);
    toast.add({ title: `Test to ${destination.name}`, description: resultText(result), color: result.ok ? "success" : "error" });
    await load();
  } catch (error) {
    toast.add({ title: getApiError("The test could not be sent.", error).message, color: "error" });
  } finally {
    const next = new Set(testing.value);
    next.delete(destination.id);
    testing.value = next;
  }
}

// ---------- delete ----------

const deleting = ref<Destination | null>(null);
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
    await api.destinations.remove(deleting.value.id);
    deleting.value = null;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete the destination.", error).message, color: "error" });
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
    const results = await Promise.allSettled(targets.map((destination) => api.destinations.remove(destination.id)));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    toast.add({
      title: failedCount ? `Deleted ${done} of ${targets.length} destinations` : `Deleted ${done} ${done === 1 ? "destination" : "destinations"}`,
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

async function copySecret() {
  if (!signingSecret.value) return;
  await navigator.clipboard.writeText(signingSecret.value);
  toast.add({ title: "Signing secret copied" });
}

// ---------- table ----------

const rowItems = (destination: Destination) => [
  [
    { label: "Send test", icon: SentIcon, disabled: testing.value.has(destination.id), onSelect: () => void test(destination) },
    { label: "Edit…", icon: PencilIcon, onSelect: () => openEdit(destination) },
    { label: destination.enabled ? "Disable" : "Enable", icon: CircleIcon, onSelect: () => void setEnabled(destination, !destination.enabled) },
  ],
  [{ label: "Delete…", icon: TrashIcon, color: "error" as const, onSelect: () => (deleting.value = destination) }],
];

const UDropdownMenu = resolveComponent("UDropdownMenu");
const UTooltip = resolveComponent("UTooltip");
const muted = (child: ReturnType<typeof h> | string) => h("span", { class: "text-(--ui-text-muted)" }, child);
const dimmed = (text: string) => h("span", { class: "text-(--ui-text-dimmed)" }, text);

const COLUMN_LABELS: Record<string, string> = { name: "Name", type: "Type", target: "Sends to", state: "State", delivery: "Last delivery", created: "Created" };
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;

const columns: TableColumn<Destination>[] = [
  selectionColumn<Destination>(),
  {
    id: "name",
    header: sortHeader("Name"),
    enableHiding: false,
    meta: { class: { td: "max-w-[22rem]" } },
    cell: ({ row }) =>
      h(
        "button",
        {
          type: "button",
          class: `${ROW_NAME_LINK} inline-flex max-w-full items-center gap-2 text-left`,
          onClick: (event: Event) => {
            event.stopPropagation();
            openEdit(row.original);
          },
        },
        [
          h(IconGlyph, { icon: DESTINATION_TYPE_ICONS[row.original.type], class: "size-4 shrink-0 text-(--ui-text-muted)" }),
          h(HighlightedText, { text: row.original.name, query: search.value, class: "truncate" }),
        ],
      ),
  },
  { id: "type", header: sortHeader("Type"), cell: ({ row }) => muted(DESTINATION_TYPE_LABELS[row.original.type]) },
  {
    id: "target",
    header: sortHeader("Sends to"),
    meta: { class: { td: "max-w-[20rem]" } },
    cell: ({ row }) => {
      const target = where(row.original);
      return target ? h(HighlightedText, { text: target, query: search.value, class: "block truncate font-mono text-xs text-(--ui-text-muted)", title: target }) : dimmed("-");
    },
  },
  {
    id: "state",
    header: sortHeader("State"),
    cell: ({ row }) =>
      row.original.enabled
        ? h("span", { class: "text-xs text-(--ui-success)" }, "Enabled")
        : h("span", { class: "text-xs text-(--ui-text-dimmed)" }, [
            "Disabled",
            row.original.disabledAt ? [" ", h(Timestamp, { date: row.original.disabledAt, format: "relative", action: "Disabled" })] : null,
          ]),
  },
  {
    id: "delivery",
    header: sortHeader("Last delivery"),
    cell: ({ row }) => {
      const destination = row.original;
      if (testing.value.has(destination.id)) return dimmed("Sending a test…");
      if (!destination.lastDeliveryAt) return dimmed("Never");
      const when = h(Timestamp, { date: destination.lastDeliveryAt, format: "relative", action: "Last sent" });
      if (!destination.lastDeliveryError)
        return h("span", { class: "inline-flex items-center gap-1.5 text-(--ui-text-muted)" }, [when, h("span", { class: "text-xs text-(--ui-success)" }, "OK")]);
      return h("span", { class: "inline-flex items-center gap-1.5 text-(--ui-text-muted)" }, [
        when,
        h(UTooltip, { text: destination.lastDeliveryError, ui: { content: "h-auto max-w-80 py-1.5", text: "whitespace-normal" } }, () =>
          h("span", { class: "inline-flex items-center gap-1 text-xs text-(--ui-error)" }, [h(IconGlyph, { icon: InfoIcon, class: "size-3.5" }), "Failed"]),
        ),
      ]);
    },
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
const SORT_OPTIONS = ["name", "type", "target", "state", "delivery", "created"].map((key) => ({ key, label: columnLabel(key) }));
const columnPinning = ref({ left: ["select"], right: ["actions"] });
const columnVisibility = useLocalStorage<Record<string, boolean>>("loglane.alert-destinations.columns", { created: false });
const table = useTemplateRef("table");
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Destinations" description="Where alert notifications go: Slack, webhooks and email.">
      <template #actions>
        <Button size="sm" @click="openCreate"><Icon :icon="PlusIcon" />New destination</Button>
      </template>
    </PageHeader>

    <div v-if="email && !email.available" class="flex items-center justify-between gap-3 border-t border-(--ui-border) bg-(--ui-bg-elevated)/50 py-2 pr-1.5 pl-3 sm:pr-4.5 sm:pl-6">
      <p class="text-sm text-(--ui-text-muted)">Email destinations are not available.</p>
      <Button variant="secondary" size="sm" @click="enableEmailOpen = true">Enable email</Button>
    </div>
    <EnableEmailModal v-model:open="enableEmailOpen" />

    <div v-if="failed && !destinations" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          search-label="Search destinations"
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
              <template v-if="destinations"><span class="font-mono tabular-nums">{{ filteredRows.length }}</span> {{ filteredRows.length === 1 ? "destination" : "destinations" }}</template>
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
        :get-row-id="(row: Destination) => row.id"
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

      <ListEmptyState v-if="empty" :empty="empty" :count="hiddenCount" :query="search" one="destination" many="destinations" :icon="MegaphoneIcon" class="border-y border-(--ui-border)" @clear="clearFilters" @clear-search="search = ''">
        <Button size="sm" variant="secondary" @click="openCreate"><Icon :icon="PlusIcon" />New destination</Button>
      </ListEmptyState>
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" one="destination" many="destinations" @clear="clearFilters" />
      <TablePagination v-if="!empty" v-model:page="page" v-model:per-page="perPage" :total-pages="totalPages" :total="filteredRows.length" one="destination" many="destinations" :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]" />
    </template>

    <DestinationModal v-model:open="modalOpen" :destination="editing" :email="email" :busy="busy" @create="create" @update="update" />

    <UModal :open="signingSecret !== null" title="Webhook signing secret" description="Copy it now: Loglane does not show it again." @update:open="(value: boolean) => (value ? null : (signingSecret = null))">
      <template #body>
        <div class="flex flex-col gap-3">
          <div class="flex items-center gap-2 rounded-md px-3 py-2 font-mono text-xs break-all shadow-hairline">
            <span class="flex-1">{{ signingSecret }}</span>
            <Button variant="ghost" size="icon-xs" aria-label="Copy" @click="copySecret"><Icon :icon="CopyIcon" /></Button>
          </div>
          <p class="text-sm text-(--ui-text-muted)">
            Each request carries <code class="font-mono text-xs">x-loglane-signature</code>, the hex HMAC-SHA256 of the raw body with this secret. Compare it before trusting the payload, and use
            <code class="font-mono text-xs">x-loglane-delivery</code> to drop duplicates.
          </p>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end"><Button @click="signingSecret = null">Done</Button></div>
      </template>
    </UModal>

    <ConfirmModal
      v-model:open="deleteOpen"
      :title="`Delete “${deleting?.name ?? ''}”?`"
      description="Rules and heartbeats that use it stop notifying it."
      confirm-label="Delete destination"
      :busy="deleteBusy"
      @confirm="remove"
    />
    <BulkDeleteModal
      v-model="bulkOpen"
      :count="selectedRows.length"
      one="destination"
      many="destinations"
      :loading="bulkDeleting"
      detail="Rules and heartbeats that use them stop notifying them. This cannot be undone."
      @confirm="bulkDelete"
    />
  </div>
</template>

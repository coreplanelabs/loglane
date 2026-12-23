<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui";
import { useLocalStorage } from "@vueuse/core";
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
import PersonName from "~/components/PersonName.vue";
import { TOKEN_KIND_LABELS, useTokens } from "~/composables/tokens/useTokens";
import { useMembers, useWorkspace } from "~/composables/useWorkspace";
import { useListEmpty } from "~/composables/useListEmpty";
import { useListFilters } from "~/composables/useListFilters";
import { useRecordList } from "~/composables/useRecordList";
import { getApiError, type Token, type TokenKind } from "~/utils/api-types";
import { AlertCircleIcon, HistoryIcon, KeyIcon, PencilIcon, PlusIcon, RadioIcon, TrashIcon } from "~/utils/icons";
import { type ListFilterProperty, type ListFilters, matchesListFilter } from "~/utils/list-filters";
import { selectionColumn } from "~/utils/table-selection";
import { listSorting, sortHeader } from "~/utils/table-sort";
import { LIST_TABLE_UI, ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON, ROW_NAME_LINK, TABLE_GUTTER } from "~/utils/table-rows";

// The ingest tokens or API keys as a list page's table: search, a "used" filter, sort, columns, rename and
// revoke per row, and revoking several at once. The tokens are shared state (useTokens), so a token created
// on the page shows here at once.
const props = withDefaults(defineProps<{ kind: TokenKind; canCreate?: boolean }>(), { canCreate: true });
const emit = defineEmits<{ create: [] }>();

const { tokens, loaded, error, list, rename, revoke } = useTokens(props.kind);
// Renaming and revoking follow the person's scopes in the workspace.
const { can, scopes: held } = useWorkspace();
const resource = computed(() => (props.kind === "api" ? "api_keys" : "telemetry_tokens"));
const canRename = computed(() => can(`${resource.value}:write`));
const canRevoke = computed(() => can(`${resource.value}:delete`));
const { label: personLabel } = useMembers();
// A key holds every scope its owner had when it was made, or the ones picked then.
const scopesLabel = (token: Token) => {
  if (!token.scopes) return "";
  if (token.scopes.length >= held.value.length && held.value.every((scope) => token.scopes?.includes(scope))) return "All";
  return `${token.scopes.length} ${token.scopes.length === 1 ? "scope" : "scopes"}`;
};
const toast = useToast();
const label = computed(() => TOKEN_KIND_LABELS[props.kind]);
const kindIcon = computed(() => (props.kind === "api" ? KeyIcon : RadioIcon));
const reloading = ref(false);
async function reload() {
  reloading.value = true;
  try {
    await list();
  } finally {
    reloading.value = false;
  }
}

const usageOf = (token: Token) => (token.lastUsedAt ? "used" : "never");
const FILTER_KEYS = ["used"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const matchesToken = (token: Token, { used }: ListFilters<FilterKey>) => !used || matchesListFilter(usageOf(token), used);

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
} = useRecordList<Token, FilterKey>({
  rows: computed(() => (loaded.value ? tokens.value : null)),
  filterKeys: FILTER_KEYS,
  defaultSort: { key: "created", direction: "desc" },
  matches: matchesToken,
  searchFields: (token) => [token.name, token.hint, personLabel(token.ownerId ?? token.createdBy)],
  sortValue: (token, key) => {
    if (key === "name") return token.name;
    if (key === "hint") return token.hint;
    if (key === "owner") return personLabel(token.ownerId ?? token.createdBy);
    if (key === "scopes") return token.scopes?.length ?? 0;
    if (key === "used") return token.lastUsedAt;
    return token.createdAt;
  },
});

const filterProperties = computed<ListFilterProperty[]>(() => [
  {
    key: "used",
    label: "Last used",
    icon: HistoryIcon,
    plural: "states",
    options: [
      { value: "used", label: "Used" },
      { value: "never", label: "Never used" },
    ],
  },
]);
const { filtersOn, counts: filterCounts, hiddenCount } = useListFilters({ properties: filterProperties, filters, rows: searchedRows, matches: matchesToken });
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
    title: `No ${label.value.many} yet`,
    description:
      props.kind === "api"
        ? "Create one for each script, CI job, CLI or agent, so each can be revoked on its own."
        : "Create one for each service, so each can be revoked on its own.",
  },
});

// ---------- rename and revoke ----------

const renaming = ref<Token | null>(null);
const newName = ref("");
const revoking = ref<Token | null>(null);
const busy = ref(false);

const renameOpen = computed({
  get: () => renaming.value !== null,
  set: (open: boolean) => {
    if (!open) renaming.value = null;
  },
});
const revokeOpen = computed({
  get: () => revoking.value !== null,
  set: (open: boolean) => {
    if (!open) revoking.value = null;
  },
});

function startRename(token: Token) {
  renaming.value = token;
  newName.value = token.name;
}

async function confirmRename() {
  const token = renaming.value;
  const name = newName.value.trim();
  if (!token || !name) return;
  busy.value = true;
  try {
    await rename(token.id, name);
    renaming.value = null;
  } catch (err) {
    toast.add({ title: getApiError("Loglane could not rename it.", err).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

async function confirmRevoke() {
  const token = revoking.value;
  if (!token) return;
  busy.value = true;
  try {
    await revoke(token.id);
    revoking.value = null;
    toast.add({ title: `Revoked ${token.name}` });
  } catch (err) {
    toast.add({ title: getApiError("Loglane could not revoke it.", err).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

const REVOKE_DETAIL = computed(() =>
  props.kind === "ingest"
    ? "Anything sending telemetry with these tokens gets a 401 from then on, and its events are lost. This cannot be undone."
    : "Any agent, script or CLI using these keys loses access to the API and the MCP endpoint. This cannot be undone.",
);
const bulkOpen = ref(false);
const bulkRevoking = ref(false);
async function bulkRevoke() {
  const targets = selectedRows.value;
  if (!targets.length) return;
  bulkRevoking.value = true;
  try {
    const results = await Promise.allSettled(targets.map((token) => revoke(token.id)));
    const failedCount = results.filter((result) => result.status === "rejected").length;
    const done = targets.length - failedCount;
    toast.add({
      title: failedCount ? `Revoked ${done} of ${targets.length} ${label.value.many}` : `Revoked ${done} ${done === 1 ? label.value.one : label.value.many}`,
      description: failedCount ? `${failedCount} could not be revoked.` : undefined,
      color: failedCount ? "warning" : undefined,
    });
    clearSelection();
    bulkOpen.value = false;
  } finally {
    bulkRevoking.value = false;
  }
}

// ---------- table ----------

const rowItems = (token: Token) => [
  ...(canRename.value ? [[{ label: "Rename…", icon: PencilIcon, onSelect: () => startRename(token) }]] : []),
  ...(canRevoke.value ? [[{ label: `Revoke ${label.value.one}…`, icon: TrashIcon, color: "error" as const, onSelect: () => (revoking.value = token) }]] : []),
];

const UDropdownMenu = resolveComponent("UDropdownMenu");
const muted = (child: ReturnType<typeof h> | string) => h("span", { class: "text-(--ui-text-muted)" }, child);
const dimmed = (text: string) => h("span", { class: "text-(--ui-text-dimmed)" }, text);

const COLUMN_LABELS: Record<string, string> = {
  name: "Name",
  hint: "Key",
  owner: props.kind === "api" ? "Owner" : "Created by",
  scopes: "Scopes",
  created: "Created",
  used: "Last used",
};
const columnLabel = (id: string) => COLUMN_LABELS[id] ?? id;

const columns: TableColumn<Token>[] = [
  ...(canRevoke.value ? [selectionColumn<Token>()] : []),
  {
    id: "name",
    header: sortHeader("Name"),
    enableHiding: false,
    meta: { class: { td: "max-w-[28rem]" } },
    cell: ({ row }) =>
      h("span", { class: `${ROW_NAME_LINK} inline-flex max-w-full items-center gap-2` }, [
        h(IconGlyph, { icon: kindIcon.value, class: "size-4 shrink-0 text-(--ui-text-dimmed)" }),
        h(HighlightedText, { text: row.original.name, query: search.value, class: "truncate" }),
      ]),
  },
  {
    id: "hint",
    header: sortHeader("Key"),
    cell: ({ row }) => h(HighlightedText, { text: row.original.hint, query: search.value, class: "font-mono text-xs text-(--ui-text-muted)" }),
  },
  {
    id: "owner",
    header: sortHeader(props.kind === "api" ? "Owner" : "Created by"),
    cell: ({ row }) => muted(h(PersonName, { userId: row.original.ownerId ?? row.original.createdBy })),
  },
  ...(props.kind === "api"
    ? [{ id: "scopes", header: sortHeader("Scopes"), cell: ({ row }: { row: { original: Token } }) => muted(scopesLabel(row.original)) } satisfies TableColumn<Token>]
    : []),
  { id: "created", header: sortHeader("Created"), cell: ({ row }) => muted(h(Timestamp, { date: row.original.createdAt, format: "relative", action: "Created" })) },
  {
    id: "used",
    header: sortHeader("Last used"),
    cell: ({ row }) => (row.original.lastUsedAt ? muted(h(Timestamp, { date: row.original.lastUsedAt, format: "relative", action: "Last used" })) : dimmed("Never")),
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) =>
      h(
        "div",
        { class: "text-right", onClick: (event: Event) => event.stopPropagation() },
        rowItems(row.original).length
          ? h(UDropdownMenu, { items: rowItems(row.original), content: { align: "end" } }, () =>
              h(Button, { ...ROW_ACTIONS_BUTTON, size: "icon-sm" }, () => h(IconGlyph, { icon: ROW_ACTIONS_ICON })),
            )
          : undefined,
      ),
  },
];

const sorting = listSorting({ sort, customSort, setSort });
const SORT_OPTIONS = ["name", "hint", "owner", ...(props.kind === "api" ? ["scopes"] : []), "created", "used"].map((key) => ({ key, label: columnLabel(key) }));
const columnPinning = ref({ left: ["select"], right: ["actions"] });
const columnVisibility = useLocalStorage<Record<string, boolean>>(`loglane.tokens-${props.kind}.columns`, {});
const table = useTemplateRef("table");
</script>

<template>
  <div class="flex flex-col">
    <div v-if="error && !loaded" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ error.message }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="reload">Try again</Button>
    </div>

    <template v-else>
      <ListHeader>
        <TableToolbar
          v-model:query="search"
          :search-label="`Search ${label.many}`"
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
          @refresh="reload"
        >
          <template #start>
            <span class="pl-2.5 text-xs text-(--ui-text-muted)">
              <template v-if="loaded"><span class="font-mono tabular-nums">{{ filteredRows.length }}</span> {{ filteredRows.length === 1 ? label.one : label.many }}</template>
            </span>
          </template>
          <template #bulk>
            <BulkActionBar :selected-count="selectedRows.length" :loading="bulkRevoking" delete-label="Revoke" @delete="bulkOpen = true" @clear="clearSelection" />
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
        :get-row-id="(row: Token) => row.id"
        :data="rows"
        :columns="columns"
        :ui="LIST_TABLE_UI"
        :loading="loading"
      >
        <template #empty>
          <div class="flex flex-col gap-3 py-2"><USkeleton v-for="n in 3" :key="n" class="h-5 w-full" /></div>
        </template>
      </UTable>

      <ListEmptyState v-if="empty" :empty="empty" :count="hiddenCount" :query="search" :one="label.one" :many="label.many" :icon="kindIcon" class="border-y border-(--ui-border)" @clear="clearFilters" @clear-search="search = ''">
        <Button v-if="canCreate" size="sm" variant="secondary" @click="emit('create')"><Icon :icon="PlusIcon" />Create {{ kind === "api" ? "an API key" : "an ingest token" }}</Button>
      </ListEmptyState>
      <HiddenByFilters v-if="rows.length && hiddenCount && page === totalPages" :count="hiddenCount" :one="label.one" :many="label.many" @clear="clearFilters" />
      <TablePagination v-if="!empty" v-model:page="page" v-model:per-page="perPage" :total-pages="totalPages" :total="filteredRows.length" :one="label.one" :many="label.many" :class="[TABLE_GUTTER.bandStart, TABLE_GUTTER.iconGhostEnd]" />
    </template>

    <UModal v-model:open="renameOpen" :title="`Rename ${label.one}`">
      <template #body>
        <form id="rename-token" @submit.prevent="confirmRename">
          <Input v-model="newName" maxlength="128" autofocus aria-label="Name" />
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="renaming = null">Cancel</Button>
          <Button type="submit" form="rename-token" :loading="busy" :disabled="!newName.trim()">Rename</Button>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="revokeOpen" :title="`Revoke ${revoking?.name ?? label.one}?`" :icon="AlertCircleIcon">
      <template #body>
        <p class="text-sm text-(--ui-text-muted)">
          <template v-if="kind === 'ingest'">Anything sending telemetry with this token gets a 401 from then on, and its events are lost.</template>
          <template v-else>Any agent, script or CLI using this key loses access to the API and the MCP endpoint.</template>
          This cannot be undone.
        </p>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="revoking = null">Cancel</Button>
          <Button variant="destructive" :loading="busy" @click="confirmRevoke">Revoke</Button>
        </div>
      </template>
    </UModal>

    <BulkDeleteModal
      v-model="bulkOpen"
      :count="selectedRows.length"
      :one="label.one"
      :many="label.many"
      :loading="bulkRevoking"
      :detail="REVOKE_DETAIL"
      action-label="Revoke"
      @confirm="bulkRevoke"
    />
  </div>
</template>

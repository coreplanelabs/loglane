<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from "@nuxt/ui";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import ShareModal from "~/components/snapshots/ShareModal.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useSnapshotsApi } from "~/composables/api/snapshots";
import { getApiError } from "~/utils/api-types";
import { CameraIcon, ChartColumnIcon, CopyIcon, ExternalLinkIcon, GlobeIcon, ListTreeIcon, LockIcon, ScrollTextIcon, TrashIcon } from "~/utils/icons";
import { shareUrl } from "~/utils/shares-types";
import { formatBytes, SNAPSHOT_KIND_LABELS, type Snapshot, type SnapshotKind, visibilityLabel } from "~/utils/snapshots-types";
import { LIST_TABLE_UI, ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON, TABLE_GUTTER } from "~/utils/table-rows";
import { type SortingState, sortHeader } from "~/utils/table-sort";
import { formatTimestamp } from "~/utils/telemetry/results";

// Every snapshot that still opens (query results, a trace or a request): who can open it, until when, and a
// way to turn it off. Turning one off deletes what it stored.
definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Snapshots · Loglane" });
const KIND_ICONS: Record<SnapshotKind, string> = { results: ChartColumnIcon, trace: ListTreeIcon, request: ScrollTextIcon };

const api = useSnapshotsApi();
const toast = useToast();
const snapshots = ref<Snapshot[] | null>(null);
const failed = ref<string | null>(null);

async function load() {
  try {
    snapshots.value = await api.list();
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the snapshots.", error).message;
  }
}
onMounted(load);

const linkOf = (snapshot: Snapshot) => (import.meta.client ? shareUrl(window.location.origin, snapshot.path) : snapshot.path);
async function copy(snapshot: Snapshot) {
  await navigator.clipboard.writeText(linkOf(snapshot));
  toast.add({ title: "Link copied" });
}

// Edit visibility opens the Share window on the snapshot; each change it saves lands in the list.
const editing = ref<Snapshot | null>(null);
const editOpen = ref(false);
function replaced(next: Snapshot) {
  snapshots.value = (snapshots.value ?? []).map((entry) => (entry.id === next.id ? next : entry));
}

const deleting = ref<Snapshot | null>(null);
const deleteOpen = ref(false);
const deleteBusy = ref(false);
async function remove() {
  const target = deleting.value;
  if (!target) return;
  deleteBusy.value = true;
  try {
    await api.remove(target.id);
    snapshots.value = (snapshots.value ?? []).filter((entry) => entry.id !== target.id);
    deleteOpen.value = false;
    toast.add({ title: "Link turned off and snapshot deleted" });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete it.", error).message, color: "error" });
  } finally {
    deleteBusy.value = false;
  }
}

function actions(snapshot: Snapshot): DropdownMenuItem[][] {
  return [
    [
      { label: "Copy link", icon: CopyIcon, onSelect: () => void copy(snapshot) },
      { label: "Open", icon: ExternalLinkIcon, to: snapshot.path, target: "_blank" },
    ],
    [
      {
        label: "Edit visibility",
        icon: snapshot.visibility === "public" ? GlobeIcon : LockIcon,
        onSelect: () => {
          editing.value = snapshot;
          editOpen.value = true;
        },
      },
    ],
    [
      {
        label: "Delete",
        icon: TrashIcon,
        color: "error" as const,
        onSelect: () => {
          deleting.value = snapshot;
          deleteOpen.value = true;
        },
      },
    ],
  ];
}

const sorting = ref<SortingState>([]);
const columns: TableColumn<Snapshot>[] = [
  { id: "title", header: sortHeader("Title"), accessorFn: (row) => row.title },
  { id: "kind", header: sortHeader("Of"), accessorFn: (row) => SNAPSHOT_KIND_LABELS[row.kind] },
  { id: "visibility", header: sortHeader("Who can open it"), accessorFn: (row) => visibilityLabel(row.visibility) },
  { id: "range", header: sortHeader("Covers"), accessorFn: (row) => row.range.from },
  { id: "created", header: sortHeader("Shared"), accessorFn: (row) => row.createdAt },
  // A link that never expires sorts as the latest expiry.
  { id: "expires", header: sortHeader("Link"), accessorFn: (row) => row.expiresAt ?? Number.POSITIVE_INFINITY },
  { id: "viewed", header: sortHeader("Last viewed"), accessorFn: (row) => row.lastViewedAt ?? undefined, sortUndefined: "last" },
  { id: "size", header: sortHeader("Size", "right"), accessorFn: (row) => row.sizeBytes, meta: { class: { th: "text-right", td: "text-right" } } },
  { id: "actions", header: "" },
];
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Snapshots" description="Query results, traces and requests frozen behind a link. They are kept until the link expires or you delete it, beyond the telemetry retention." />
    <p v-if="failed" :class="['py-4 text-sm text-(--ui-error)', TABLE_GUTTER.band]">{{ failed }}</p>
    <div v-else-if="!snapshots" :class="['flex flex-col gap-2 py-4', TABLE_GUTTER.band]">
      <USkeleton v-for="n in 3" :key="n" class="h-9 w-full" />
    </div>
    <div v-else-if="!snapshots.length" class="mx-auto mt-16 flex max-w-sm flex-col items-center gap-2 px-6 text-center">
      <Icon :icon="CameraIcon" class="size-5 text-(--ui-text-dimmed)" />
      <p class="text-sm font-medium text-(--ui-text-highlighted)">Nothing shared yet</p>
      <p class="text-sm text-(--ui-text-muted)">Share a query's results in Explorer, or a trace or a request, to freeze it behind a link.</p>
    </div>
    <UTable v-else v-model:sorting="sorting" :data="snapshots" :columns="columns" :ui="LIST_TABLE_UI" class="border-t border-(--ui-border)">
      <template #title-cell="{ row }">
        <a :href="row.original.path" target="_blank" rel="noopener" class="font-medium text-(--ui-text-highlighted) hover:underline">{{ row.original.title }}</a>
        <span v-if="row.original.hasOutliers" class="ml-2 text-xs text-(--ui-text-dimmed)">with outliers</span>
        <span v-if="row.original.description" class="block max-w-96 truncate text-xs text-(--ui-text-muted)" :title="row.original.description">{{ row.original.description }}</span>
      </template>
      <template #kind-cell="{ row }">
        <span class="inline-flex items-center gap-1.5 whitespace-nowrap text-(--ui-text-muted)"><Icon :icon="KIND_ICONS[row.original.kind]" class="size-3.5" />{{ SNAPSHOT_KIND_LABELS[row.original.kind] }}</span>
      </template>
      <template #visibility-cell="{ row }">
        <span class="inline-flex items-center gap-1.5 text-(--ui-text-muted)">
          <Icon :icon="row.original.visibility === 'public' ? GlobeIcon : LockIcon" class="size-3.5" />{{ visibilityLabel(row.original.visibility) }}
        </span>
      </template>
      <template #range-cell="{ row }">
        <span class="text-xs whitespace-nowrap text-(--ui-text-muted)">{{ formatTimestamp(row.original.range.from) }} – {{ formatTimestamp(row.original.range.to) }}</span>
      </template>
      <template #created-cell="{ row }">
        <span class="whitespace-nowrap text-(--ui-text-muted)"><Timestamp :date="row.original.createdAt" format="relative" action="Shared" /></span>
        <span v-if="row.original.createdBy" class="ml-1 inline-flex items-center gap-1 text-xs text-(--ui-text-dimmed)">by <PersonName :user-id="row.original.createdBy" :avatar="false" /></span>
      </template>
      <template #expires-cell="{ row }">
        <span class="whitespace-nowrap text-(--ui-text-muted)">
          <template v-if="row.original.expiresAt">Expires <Timestamp :date="row.original.expiresAt" format="relative" action="Expires" /></template>
          <template v-else>Never expires</template>
        </span>
      </template>
      <template #viewed-cell="{ row }">
        <span class="whitespace-nowrap text-(--ui-text-muted)">
          <Timestamp v-if="row.original.lastViewedAt" :date="row.original.lastViewedAt" format="relative" action="Last viewed" />
          <template v-else>Never</template>
        </span>
      </template>
      <template #size-cell="{ row }">
        <span class="font-mono text-xs tabular-nums text-(--ui-text-muted)">{{ formatBytes(row.original.sizeBytes) }}</span>
      </template>
      <template #actions-cell="{ row }">
        <UDropdownMenu :items="actions(row.original)" :content="{ align: 'end' }">
          <Button v-bind="ROW_ACTIONS_BUTTON"><Icon :icon="ROW_ACTIONS_ICON" /></Button>
        </UDropdownMenu>
      </template>
    </UTable>
    <ShareModal v-model:open="editOpen" :existing="editing" @saved="replaced" />
    <ConfirmModal
      v-model:open="deleteOpen"
      :title="`Delete “${deleting?.title ?? ''}”?`"
      description="The link stops working for everyone who has it, and what it stored is deleted. This cannot be undone."
      confirm-label="Delete"
      :busy="deleteBusy"
      @confirm="remove"
    />
  </div>
</template>

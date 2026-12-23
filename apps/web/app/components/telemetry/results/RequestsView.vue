<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import type { TableColumn, TableRow } from "@nuxt/ui";
import { Icon } from "~/components/ui/icon";
import { ChevronDownIcon, ChevronRightIcon } from "~/utils/icons";
import InlineBar from "./InlineBar.vue";
import RequestDetails from "./RequestDetails.vue";
import { LIST_TABLE_UI } from "~/utils/table-rows";
import { sortHeader, type SortingState } from "~/utils/table-sort";
import { columnMax, formatDuration, type InvocationRow } from "~/utils/telemetry/results";

const props = defineProps<{ rows: InvocationRow[] }>();

const expanded = ref<Record<string, boolean>>({});
const sorting = ref<SortingState>([]);
const maxDuration = computed(() => columnMax(props.rows.map((row) => row.duration)));
const maxEvents = computed(() => columnMax(props.rows.map((row) => row.events.length)));

const columns: TableColumn<InvocationRow>[] = [
  { id: "expand", header: "", meta: { class: { th: "w-8 pr-0", td: "w-8 pr-0" } } },
  { id: "timestamp", header: sortHeader(() => `Timestamp (${zoneLabel()})`), accessorFn: (row) => row.timestamp, sortUndefined: "last" },
  { id: "service", header: sortHeader("Service"), accessorFn: (row) => row.service, sortUndefined: "last" },
  { id: "request", header: sortHeader("Request"), accessorFn: (row) => row.entry || undefined, sortUndefined: "last" },
  { id: "duration", header: sortHeader("Duration"), accessorFn: (row) => row.duration, sortUndefined: "last" },
  { id: "events", header: sortHeader("Events"), accessorFn: (row) => row.events.length, sortUndefined: "last" },
  { id: "status", header: sortHeader("Status"), accessorFn: (row) => row.statusCode ?? (row.failed ? "Error" : undefined), sortUndefined: "last" },
];

function toggle(_event: Event, row: TableRow<InvocationRow>) {
  row.toggleExpanded();
}
</script>

<template>
  <UTable
    v-model:expanded="expanded"
    v-model:sorting="sorting"
    :data="rows"
    :columns="columns"
    :get-row-id="(row: InvocationRow) => row.requestId"
    :ui="{ ...LIST_TABLE_UI, root: 'relative overflow-auto border-b border-(--ui-border)' }"
    @select="toggle"
  >
    <template #expand-cell="{ row }">
      <Icon :icon="row.getIsExpanded() ? ChevronDownIcon : ChevronRightIcon" class="size-4 text-(--ui-text-muted)" />
    </template>
    <template #timestamp-cell="{ row }">
      <Timestamp :date="row.original.timestamp" class="font-mono text-(--ui-text-muted)" />
    </template>
    <template #service-cell="{ row }">
      <span class="flex min-w-0 items-center gap-2.5">
        <span class="h-4 w-0.5 shrink-0 rounded-full" :class="row.original.failed ? 'bg-(--ui-error)' : 'bg-(--ui-success)'" />
        <span class="block max-w-60 truncate text-(--ui-text-highlighted)">{{ row.original.service }}</span>
      </span>
    </template>
    <template #request-cell="{ row }">
      <span class="block max-w-96 truncate font-mono text-(--ui-text-muted)" :title="row.original.entry">{{ row.original.entry || "-" }}</span>
    </template>
    <template #duration-cell="{ row }">
      <InlineBar :text="row.original.duration === undefined ? '-' : formatDuration(row.original.duration)" :value="row.original.duration" :max="maxDuration" />
    </template>
    <template #events-cell="{ row }">
      <InlineBar :text="String(row.original.events.length)" :value="row.original.events.length" :max="maxEvents" />
    </template>
    <template #status-cell="{ row }">
      <span class="font-mono tabular-nums" :class="row.original.failed ? 'text-(--ui-error)' : 'text-(--ui-text-muted)'">{{ row.original.statusCode ?? (row.original.failed ? "Error" : "-") }}</span>
    </template>
    <template #expanded="{ row }">
      <RequestDetails :request="row.original" />
    </template>
  </UTable>
</template>

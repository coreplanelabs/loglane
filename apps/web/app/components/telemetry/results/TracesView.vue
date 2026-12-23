<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import Quantity from "~/components/Quantity.vue";
import type { TableColumn, TableRow } from "@nuxt/ui";
import { Icon } from "~/components/ui/icon";
import { ChevronDownIcon, ChevronRightIcon } from "~/utils/icons";
import TraceScatter from "./TraceScatter.vue";
import TracePanel from "./trace/TracePanel.vue";
import { useMarkers } from "~/composables/useMarkers";
import { useReadOnly } from "~/composables/useReadOnly";
import { useTracePanel } from "~/composables/useTracePanel";
import { LIST_TABLE_UI } from "~/utils/table-rows";
import { sortHeader, type SortingState } from "~/utils/table-sort";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import { formatDuration, type TelemetryTrace, traceEntry, tracePoints } from "~/utils/telemetry/results";

// `query` is the query that found these traces: the scatter's Share menu links back to it.
// On a snapshot page (read-only) a row or point opens through `open`, for the traces `openable` allows.
// `bare` leaves out the scatter, for a dashboard's list widget.
const props = defineProps<{ traces: TelemetryTrace[]; from: number; to: number; query?: ExplorerQuery; openable?: (traceId: string) => boolean; bare?: boolean }>();
const emit = defineEmits<{ open: [traceId: string, list: TelemetryTrace[]] }>();

const expanded = ref<Record<string, boolean>>({});
const sorting = ref<SortingState>([]);
// A snapshot page has no live trace to expand: a row opens the trace through `open`, when it was frozen whole.
const readOnly = useReadOnly();
// The markers of the explored range, drawn on the scatter.
const { markers } = useMarkers(() => (props.bare ? null : { from: props.from, to: props.to }));
const points = computed(() => tracePoints(props.traces));
const newestFirst = computed(() => [...props.traces].sort((a, b) => b.traceStartMs - a.traceStartMs));

// A trace picked on the scatter (or a row's Open) opens in the app's trace panel, which steps through the
// traces in the table's order (newest first).
const { openTrace } = useTracePanel();
function openListed(traceId: string) {
  if (readOnly) {
    if (props.openable?.(traceId)) emit("open", traceId, newestFirst.value);
    return;
  }
  const trace = props.traces.find((item) => item.traceId === traceId);
  if (trace) openTrace(trace, { list: newestFirst.value });
}

const columns: TableColumn<TelemetryTrace>[] = [
  ...(readOnly ? [] : [{ id: "expand", header: "", meta: { class: { th: "w-8 pr-0", td: "w-8 pr-0" } } }]),
  { id: "timestamp", header: sortHeader(() => `Timestamp (${zoneLabel()})`), accessorFn: (trace) => trace.traceStartMs, sortUndefined: "last" },
  { id: "entry", header: sortHeader("Entry"), accessorFn: (trace) => traceEntry(trace), sortUndefined: "last" },
  { id: "spans", header: sortHeader("Spans"), accessorFn: (trace) => trace.spans, sortUndefined: "last" },
  { id: "duration", header: sortHeader("Duration"), accessorFn: (trace) => trace.traceDurationMs, sortUndefined: "last" },
  { id: "issues", header: sortHeader("Errors"), accessorFn: (trace) => trace.errors[0], sortUndefined: "last" },
];

function toggle(_event: Event, row: TableRow<TelemetryTrace>) {
  if (readOnly) openListed(row.original.traceId);
  else row.toggleExpanded();
}
</script>

<template>
  <div class="flex flex-col">
    <div v-if="!bare" class="px-3 py-4 sm:px-6">
      <TraceScatter bare :points="points" :from="from" :to="to" :markers="markers" :share-query="query" share-title="Trace durations" :openable="openable" @select="openListed" />
    </div>
    <UTable
      v-model:expanded="expanded"
      v-model:sorting="sorting"
      :data="newestFirst"
      :columns="columns"
      :get-row-id="(trace: TelemetryTrace) => trace.traceId"
      :ui="LIST_TABLE_UI"
      @select="toggle"
    >
      <template #expand-cell="{ row }">
        <Icon :icon="row.getIsExpanded() ? ChevronDownIcon : ChevronRightIcon" class="size-4 text-(--ui-text-muted)" />
      </template>
      <template #timestamp-cell="{ row }">
        <Timestamp :date="row.original.traceStartMs" class="font-mono text-(--ui-text-muted)" />
      </template>
      <template #entry-cell="{ row }">
        <span class="flex min-w-0 items-center gap-2.5">
          <span class="h-5 w-0.5 shrink-0 rounded-full" :class="row.original.errors.length ? 'bg-(--ui-error)' : 'bg-(--ui-success)'" />
          <span class="max-w-96 truncate text-(--ui-text-highlighted)">{{ traceEntry(row.original) }}</span>
        </span>
      </template>
      <template #spans-cell="{ row }">
        <span class="font-mono tabular-nums">{{ row.original.spans }}</span>
      </template>
      <template #duration-cell="{ row }">
        <Quantity class="font-mono" :text="formatDuration(row.original.traceDurationMs)" />
      </template>
      <template #issues-cell="{ row }">
        <span v-if="row.original.errors.length" class="block max-w-80 truncate text-(--ui-error)" :title="row.original.errors.join('\n')">{{ row.original.errors[0] }}</span>
        <span v-else class="text-(--ui-text-dimmed)">-</span>
      </template>
      <template #expanded="{ row }">
        <TracePanel :trace="row.original" @open="openListed(row.original.traceId)" />
      </template>
    </UTable>
  </div>
</template>

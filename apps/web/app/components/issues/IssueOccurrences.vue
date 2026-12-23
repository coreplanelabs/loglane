<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import type { TableColumn, TableRow } from "@nuxt/ui";
import Timestamp from "~/components/Timestamp.vue";
import JsonObject from "~/components/JsonObject.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import TimeSeriesChart from "~/components/charts/TimeSeriesChart.vue";
import { useApi } from "~/composables/useApi";
import { useMarkers } from "~/composables/useMarkers";
import { useTracePanel } from "~/composables/useTracePanel";
import { getApiError } from "~/utils/api-types";
import { issueOccurrencesQuery } from "~/utils/issues-types";
import { AlertCircleIcon, ChartLineIcon, ChevronDownIcon, ChevronRightIcon, ScrollTextIcon, TextAlignLeftIcon } from "~/utils/icons";
import { LIST_TABLE_UI } from "~/utils/table-rows";
import { sortHeader, type SortingState } from "~/utils/table-sort";
import { buildQueryRequest, resolveTimeframe, type TimeRange } from "~/utils/telemetry/query";
import { eventTraceRef, traceRefPath } from "~/utils/trace-panel";
import { eventDocument, eventSummary, type TelemetryCalculation, type TelemetryEvent, toChartCalculations } from "~/utils/telemetry/results";
const wp = useWorkspacePath();

// An issue's occurrences over the range: a count over time, then the newest events. Both are explorer
// queries filtered on the issue attribute, which the API answers from the lake.
const props = defineProps<{ issueId: string; issueTitle?: string; range: TimeRange; now: number }>();

const api = useApi();
const calculations = ref<TelemetryCalculation[] | null>(null);
const events = ref<TelemetryEvent[] | null>(null);
const hasMore = ref(false);
const chartError = ref<string | null>(null);
const eventsError = ref<string | null>(null);
let runId = 0;

async function run() {
  const id = ++runId;
  chartError.value = null;
  eventsError.value = null;
  const options = { now: props.now };
  const chart = api.telemetry
    .query(buildQueryRequest(issueOccurrencesQuery(props.issueId, props.range, "calculations"), options))
    .then((result) => {
      if (id === runId) calculations.value = result.calculations ?? [];
    })
    .catch((error) => {
      if (id === runId) chartError.value = getApiError("The occurrences chart did not load.", error).message;
    });
  const list = api.telemetry
    .query(buildQueryRequest(issueOccurrencesQuery(props.issueId, props.range, "events"), options))
    .then((result) => {
      if (id !== runId) return;
      events.value = [...(result.events?.events ?? [])].sort((a, b) => b.timestamp - a.timestamp);
      hasMore.value = result.events?.hasMore ?? false;
    })
    .catch((error) => {
      if (id === runId) eventsError.value = getApiError("The occurrences did not load.", error).message;
    });
  await Promise.all([chart, list]);
}

watch(() => [props.issueId, props.range, props.now], run, { immediate: true, deep: true });

const charts = computed(() => toChartCalculations(calculations.value ?? []));
const { markers } = useMarkers(() => resolveTimeframe(props.range, props.now));
const emptyChart = computed(
  () => !!calculations.value && !calculations.value.some((calculation) => calculation.series.some((point) => point.data.some((aggregate) => aggregate.value > 0))),
);
// A click on a row expands the event, with all its fields, as Raw data does. "View trace" opens the event's
// trace in the app's trace panel, on the event's span; back and forward step through the traces of the
// listed events. Cmd or ctrl click still opens the trace's page in a new tab.
const { onTraceLinkClick } = useTracePanel();
const traceRefs = computed(() => (events.value ?? []).flatMap((event) => eventTraceRef(event) ?? []));
const expanded = ref<Record<string, boolean>>({});
const sorting = ref<SortingState>([]);
function toggle(_event: Event, row: TableRow<TelemetryEvent>) {
  row.toggleExpanded();
}
// The chart's share menu reopens the same count over time.
const chartQuery = computed(() => issueOccurrencesQuery(props.issueId, props.range, "calculations"));
const message = (event: TelemetryEvent) => event.$metadata.error || eventSummary(event).text;
const columns: TableColumn<TelemetryEvent>[] = [
  { id: "expand", header: "", meta: { class: { th: "w-8 pr-0", td: "w-8 pr-0" } } },
  {
    id: "time",
    header: sortHeader(() => `Time (${zoneLabel()})`),
    accessorFn: (event) => event.timestamp,
    sortUndefined: "last",
    cell: ({ row }) => h("span", { class: "font-mono text-(--ui-text-muted)" }, h(Timestamp, { date: row.original.timestamp })),
  },
  {
    id: "service",
    header: sortHeader("Service"),
    accessorFn: (event) => event.$metadata.service ?? undefined,
    sortUndefined: "last",
    meta: { class: { td: "max-w-[12rem]" } },
    cell: ({ row }) => h("span", { class: "block truncate text-(--ui-text-muted)" }, row.original.$metadata.service ?? "–"),
  },
  {
    id: "message",
    header: sortHeader("Message"),
    accessorFn: (event) => message(event) || undefined,
    sortUndefined: "last",
    meta: { class: { td: "max-w-[40rem]" } },
    cell: ({ row }) => h("span", { class: "block truncate", title: message(row.original) }, message(row.original)),
  },
  {
    id: "trace",
    header: () => h("div", { class: "text-right" }, "Trace"),
    cell: ({ row }) => {
      const ref = eventTraceRef(row.original);
      return h(
        "div",
        { class: "text-right" },
        ref
          ? h(
              "a",
              {
                href: wp(traceRefPath(ref)),
                class: "inline-flex items-center gap-1 text-xs text-(--ui-text-muted) hover:text-(--ui-text-highlighted)",
                onClick: (event: MouseEvent) => {
                  event.stopPropagation();
                  onTraceLinkClick(event, ref, { list: traceRefs.value });
                },
              },
              "View trace",
            )
          : h("span", { class: "text-xs text-(--ui-text-dimmed)" }, "–"),
      );
    },
  },
];
</script>

<template>
  <Panel title="Occurrences" :icon="ChartLineIcon" flush aria-label="Occurrences over time">
    <div class="px-3 py-4 sm:px-6">
      <p v-if="chartError" class="flex items-center gap-2 text-sm text-(--ui-error)"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ chartError }}</p>
      <USkeleton v-else-if="!calculations" class="h-[220px] w-full" />
      <p v-else-if="emptyChart" class="flex h-44 items-center justify-center text-sm text-(--ui-text-muted)">No occurrences in this range. Pick a longer range to see older ones.</p>
      <TimeSeriesChart
        v-else
        bare
        title="Occurrences over time"
        :data="charts"
        y-label="Occurrences"
        :height="180"
        :markers="markers"
        :share-query="chartQuery"
        :share-title="issueTitle ? `Occurrences of ${issueTitle}` : 'Issue occurrences'"
      />
    </div>
  </Panel>

  <Panel title="Latest events" :icon="ScrollTextIcon" flush aria-label="Latest occurrences">
    <div v-if="eventsError" class="flex items-center gap-2 bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ eventsError }}</div>
    <div v-else-if="!events" class="flex flex-col gap-3 px-3 py-4 sm:px-6"><USkeleton v-for="n in 4" :key="n" class="h-5 w-full" /></div>
    <p v-else-if="events.length === 0" class="px-3 py-6 text-center text-sm text-(--ui-text-muted) sm:px-6">No events in this range.</p>
    <template v-else>
      <UTable
        v-model:expanded="expanded"
        v-model:sorting="sorting"
        :data="events"
        :columns="columns"
        :get-row-id="(event: TelemetryEvent) => event.$metadata.id"
        :ui="{ ...LIST_TABLE_UI, root: 'relative overflow-auto' }"
        @select="toggle"
      >
        <template #expand-cell="{ row }">
          <Icon :icon="row.getIsExpanded() ? ChevronDownIcon : ChevronRightIcon" class="size-4 text-(--ui-text-muted)" />
        </template>
        <template #expanded="{ row }">
          <div class="px-3">
            <JsonObject :data="eventDocument(row.original)">
              <template v-if="eventTraceRef(row.original)" #actions>
                <Button variant="ghost" size="sm" class="text-(--ui-text-muted) hover:text-(--ui-text)" as-child>
                  <a :href="wp(traceRefPath(eventTraceRef(row.original)!))" @click="onTraceLinkClick($event, eventTraceRef(row.original)!, { list: traceRefs })"
                    ><Icon :icon="TextAlignLeftIcon" />View trace</a
                  >
                </Button>
              </template>
            </JsonObject>
          </div>
        </template>
      </UTable>
      <p v-if="hasMore" class="border-t border-(--ui-border) px-3 py-2 text-xs text-(--ui-text-muted) sm:px-6">
        Showing the newest <span class="font-mono tabular-nums">{{ events.length }}</span>. Open in Explorer to page through the rest.
      </p>
    </template>
  </Panel>
</template>

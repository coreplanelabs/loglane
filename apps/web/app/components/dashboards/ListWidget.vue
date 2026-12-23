<script setup lang="ts">
import type { PatternResult } from "@loglane/telemetry/query";
import PatternSlideover from "~/components/telemetry/results/PatternSlideover.vue";
import PatternsView from "~/components/telemetry/results/PatternsView.vue";
import RawDataView from "~/components/telemetry/results/RawDataView.vue";
import RequestsView from "~/components/telemetry/results/RequestsView.vue";
import TracesView from "~/components/telemetry/results/TracesView.vue";
import { LIST_WIDGET_ROWS } from "~/utils/dashboards";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import { invocationRows, type TelemetryQueryResult } from "~/utils/telemetry/results";

// A list widget: a non-calculation query's latest rows, drawn by the same view as in Explorer (requests,
// traces, patterns or raw data), without the view's chart. Rows open as they do in Explorer.
const props = defineProps<{ query: ExplorerQuery; result: TelemetryQueryResult | null }>();

const timeframe = computed(() => props.result?.run.timeframe ?? { from: 0, to: 0 });
const requests = computed(() => invocationRows(props.result?.invocations ?? {}).slice(0, LIST_WIDGET_ROWS));
const traces = computed(() => (props.result?.traces ?? []).slice(0, LIST_WIDGET_ROWS));
const patterns = computed(() => (props.result?.patterns ?? []).slice(0, LIST_WIDGET_ROWS));
const events = computed(() => (props.result?.events?.events ?? []).slice(0, LIST_WIDGET_ROWS));
const empty = computed(() => {
  switch (props.query.view) {
    case "invocations":
      return requests.value.length === 0;
    case "traces":
      return traces.value.length === 0;
    case "patterns":
      return patterns.value.length === 0;
    case "events":
      return events.value.length === 0;
    default:
      return true;
  }
});

const openedPattern = ref<PatternResult | null>(null);
</script>

<template>
  <div v-if="!result" class="flex flex-col gap-2 p-1" aria-busy="true">
    <USkeleton v-for="n in 5" :key="n" class="h-7 w-full rounded-md" />
  </div>
  <p v-else-if="empty" class="flex h-40 items-center justify-center text-sm text-(--ui-text-muted)">Nothing in this time range.</p>
  <RequestsView v-else-if="query.view === 'invocations'" :rows="requests" />
  <TracesView v-else-if="query.view === 'traces'" :traces="traces" :from="timeframe.from" :to="timeframe.to" :query="query" bare />
  <template v-else-if="query.view === 'patterns'">
    <PatternsView :patterns="patterns" openable @open="(pattern) => (openedPattern = pattern)" />
    <PatternSlideover v-model:pattern="openedPattern" :patterns="patterns" :query="query" :timeframe="timeframe" />
  </template>
  <RawDataView
    v-else-if="query.view === 'events'"
    :events="events"
    :series="[]"
    :total="events.length"
    :span-ms="timeframe.to - timeframe.from"
    :has-more="false"
    :loading-more="false"
    :query="query"
    bare
  />
</template>

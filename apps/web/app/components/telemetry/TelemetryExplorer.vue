<script setup lang="ts">
import type { Ref } from "vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { ChartLineIcon, EraserIcon, LayersIcon, ListTreeIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, RefreshCwIcon, ScrollTextIcon, ZapIcon } from "~/utils/icons";
import { TABLE_GUTTER } from "~/utils/table-rows";
import QueryBuilder from "./QueryBuilder.vue";
import TimeframePicker from "./TimeframePicker.vue";
import QueryStats from "./results/QueryStats.vue";
import RawDataView from "./results/RawDataView.vue";
import PatternSlideover from "./results/PatternSlideover.vue";
import PatternsView from "./results/PatternsView.vue";
import RequestsView from "./results/RequestsView.vue";
import ResultState from "./results/ResultState.vue";
import TracesView from "./results/TracesView.vue";
import VisualisationView from "./results/VisualisationView.vue";
import { useTelemetryExplorer } from "~/composables/telemetry/useTelemetryExplorer";
import SuggestedQueries from "~/components/telemetry/SuggestedQueries.vue";
import { provideEventFieldActions } from "~/composables/useEventFieldActions";
import { useShownResults } from "~/composables/useResultsSnapshot";
import { VIEW_LABELS } from "~/utils/telemetry/labels";
import { EXPLORER_VIEWS, type ExplorerQuery, type ExplorerView } from "~/utils/telemetry/query";
import { invocationRows } from "~/utils/telemetry/results";
import type { PatternResult } from "@loglane/telemetry/query";

// `standalone` keeps the query in `v-model:query` instead of the URL (the dashboard's widget editor);
// `views` limits the result tabs, and with one view the tabs are hidden. `fieldActions` (the Explorer page only)
// gives each value of an event's JSON a menu that filters, groups or charts by it.
const props = withDefaults(defineProps<{ maxDays?: number; standalone?: boolean; views?: readonly ExplorerView[]; fieldActions?: boolean }>(), {
  views: () => EXPLORER_VIEWS,
});
defineEmits<{ sendData: [] }>();
// `header` draws above the builder and results; `builder-title` replaces the builder's title (Explorer's quick open).
const slots = defineSlots<{ header(): unknown; "builder-title"?(): unknown }>();
const query = defineModel<ExplorerQuery>("query");

const { idle, applied, draft, clear, result, events, loading, loadingMore, hasMore, error, run, apply, setView, setRange, refresh, loadMore } = useTelemetryExplorer(
  props.standalone ? { query: query as Ref<ExplorerQuery> } : {},
);

// A span dragged on any chart of the results becomes the explorer's range.
provideChartZoom((from, to) => setRange({ kind: "absolute", from, to }, undefined));

if (props.fieldActions) provideEventFieldActions((change) => void apply(change(draft.value)));

// The widget editor saves what the builder holds, run or not.
defineExpose({ draft });

// The builder stays in the page.
const builderInSidebar = false;
// The builder folds away entirely, for more room for the results; the results' toolbar brings it back.
const builderOpen = useCookie<boolean>("loglane-builder-open", { default: () => true, maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });

const VIEW_ICONS = { calculations: ChartLineIcon, invocations: ZapIcon, traces: ListTreeIcon, patterns: LayersIcon, events: ScrollTextIcon } as const;

// A pattern opens beside the list, with its logs and tokens.
const openedPattern = ref<PatternResult | null>(null);

const view = computed({
  get: () => applied.value.view,
  set: (next: ExplorerView) => void setView(next),
});

// Results from another view stay on screen only while the new view loads its own.
const shown = computed(() => (result.value?.run.view === applied.value.view ? result.value : null));
const timeframe = computed(() => shown.value?.run.timeframe ?? { from: 0, to: 0 });
// New results close the pattern that was open.
watch(shown, () => (openedPattern.value = null));
const requests = computed(() => invocationRows(shown.value?.invocations ?? {}));
const empty = computed(() => {
  const current = shown.value;
  if (!current) return false;
  switch (current.run.view) {
    case "calculations":
      return !current.calculations?.some((calculation) => calculation.aggregates.length > 0);
    case "invocations":
      return requests.value.length === 0;
    case "traces":
      return !current.traces?.length;
    case "patterns":
      return !current.patterns?.length;
    case "events":
      return events.value.length === 0;
    default:
      return true;
  }
});
// What the page's Share menu freezes: the query on screen and its window, on any tab (a snapshot holds them
// all). The Visualisation tab adds the Outliers comparison open under its charts (its effect runs after this one).
const shownResults = useShownResults();
watchEffect(() => {
  if (!shownResults) return;
  const current = shown.value;
  shownResults.value = current ? { query: applied.value, timeframe: current.run.timeframe, outliers: null } : null;
});

const state = computed<"loading" | "error" | "empty" | null>(() => {
  if (error.value && !loading.value) return "error";
  if (!shown.value) return "loading";
  return empty.value ? "empty" : null;
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <!-- A page can draw its own title row above the builder and results. -->
    <slot name="header" />
    <!-- Full bleed: the builder and the results touch the sidebar and the window's edge, split by one hairline. -->
    <div class="flex min-h-0 flex-1 flex-col lg:flex-row" :class="!standalone && 'border-t border-(--ui-border)'">
      <QueryBuilder
        v-if="!builderInSidebar && builderOpen"
        v-model="draft"
        :running="loading"
        :secondary-run="standalone"
        class="w-full shrink-0 border-(--ui-border) max-lg:max-h-[70vh] max-lg:border-b lg:w-74 lg:border-r"
        @run="run"
      >
        <template v-if="slots['builder-title']" #title><slot name="builder-title" /></template>
        <template #actions>
          <UTooltip v-if="!standalone" text="Clear the query">
            <Button variant="ghost" size="icon-xs" class="text-(--ui-text-muted)" aria-label="Clear the query" @click="clear"><Icon :icon="EraserIcon" /></Button>
          </UTooltip>
          <UTooltip text="Hide the query builder">
            <Button variant="ghost" size="icon-xs" class="text-(--ui-text-muted)" aria-label="Hide the query builder" @click="builderOpen = false"><Icon :icon="PanelLeftCloseIcon" /></Button>
          </UTooltip>
        </template>
      </QueryBuilder>
      <section class="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Query results">
        <div class="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-(--ui-border) py-2" :class="TABLE_GUTTER.band">
          <div class="flex min-w-0 items-center gap-2">
          <UTooltip v-if="!builderOpen" text="Show the query builder">
            <Button variant="ghost" size="icon-sm" class="-ml-1.5 text-(--ui-text-muted)" aria-label="Show the query builder" @click="builderOpen = true"><Icon :icon="PanelLeftOpenIcon" /></Button>
          </UTooltip>
          <Tabs v-if="views.length > 1" v-model="view">
            <TabsList>
              <TabsTrigger v-for="option in views" :key="option" :value="option">
                <Icon :icon="VIEW_ICONS[option]" />{{ VIEW_LABELS[option] }}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          </div>
          <div class="flex items-center gap-3">
            <QueryStats v-if="shown" :statistics="shown.statistics" />
            <!-- The timeframe sits with the results it scopes, on every page that embeds the explorer. -->
            <span v-if="shown" class="h-5 w-px bg-(--ui-border)" aria-hidden="true" />
            <div class="flex items-center gap-1">
              <TimeframePicker :range="draft.range" :bucket-ms="draft.bucketMs" :max-days="maxDays" @apply="setRange" />
              <UTooltip text="Run the query again">
                <Button variant="ghost" size="icon-sm" aria-label="Run the query again" :disabled="loading" @click="refresh">
                  <Icon :icon="RefreshCwIcon" :class="{ 'animate-spin': loading }" />
                </Button>
              </UTooltip>
            </div>
          </div>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto transition-opacity" :class="{ 'opacity-60': loading && !!shown }">
          <SuggestedQueries v-if="idle" :range="draft.range" @run="apply" />
          <ResultState v-else-if="state" :kind="state" :error="error" :standalone="standalone" :view="applied.view" @retry="refresh" @send-data="$emit('sendData')" />
          <template v-else-if="shown">
            <VisualisationView
              v-if="shown.run.view === 'calculations'"
              :calculations="shown.calculations ?? []"
              :query="applied"
              :timeframe="shown.run.timeframe"
              :url-state="!standalone"
            />
            <RequestsView v-else-if="shown.run.view === 'invocations'" :rows="requests" />
            <TracesView v-else-if="shown.run.view === 'traces'" :traces="shown.traces ?? []" :from="timeframe.from" :to="timeframe.to" :query="applied" />
            <template v-else-if="shown.run.view === 'patterns'">
              <PatternsView :patterns="shown.patterns ?? []" openable @open="(pattern) => (openedPattern = pattern)" />
              <PatternSlideover v-model:pattern="openedPattern" :patterns="shown.patterns ?? []" :query="applied" :timeframe="shown.run.timeframe" />
            </template>
            <RawDataView
              v-else-if="shown.run.view === 'events'"
              :events="events"
              :series="shown.events?.series ?? []"
              :total="shown.events?.count ?? events.length"
              :span-ms="timeframe.to - timeframe.from"
              :has-more="hasMore"
              :loading-more="loadingMore"
              :query="applied"
              @load-more="loadMore"
            />
          </template>
        </div>
      </section>
    </div>
  </div>
</template>

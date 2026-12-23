<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import ListWidget from "./ListWidget.vue";
import WidgetChart from "./WidgetChart.vue";
import WidgetExpandModal from "./WidgetExpandModal.vue";
import { useApi } from "~/composables/useApi";
import { useMarkers } from "~/composables/useMarkers";
import { getApiError, WIDGET_WIDTHS, type WidgetDraft, type WidgetType, type WidgetWidth } from "~/utils/api-types";
import { chartTypesFor, LIST_WIDGET_ROWS, WIDGET_TYPE_LABELS, WIDGET_WIDTH_LABELS } from "~/utils/dashboards";
import { ArrowExpand01Icon, ArrowLeftIcon, CodeXmlIcon, ArrowRightSmallIcon, ChartLineIcon, EllipsisIcon, PencilIcon, TrashIcon } from "~/utils/icons";
import { buildQueryRequest, encodeExplorerQuery, resolveTimeframe, type TimeRange } from "~/utils/telemetry/query";
import type { TelemetryCalculation, TelemetryQueryResult } from "~/utils/telemetry/results";
const wp = useWorkspacePath();

// One widget: runs its own query over the dashboard's range and draws it as the widget's type.
const props = defineProps<{
  widget: WidgetDraft;
  range: TimeRange;
  // The moment "now" means for this refresh, shared by every widget so relative ranges line up.
  now: number;
  editing: boolean;
  first: boolean;
  last: boolean;
  limit: <T>(task: () => Promise<T>) => Promise<T>;
}>();
const emit = defineEmits<{ change: [patch: Partial<WidgetDraft>]; move: [delta: -1 | 1]; remove: []; edit: []; embed: [] }>();

const api = useApi();

const calculations = ref<TelemetryCalculation[] | null>(null);
// A list widget keeps the whole result: its rows are requests, traces, patterns or events.
const result = shallowRef<TelemetryQueryResult | null>(null);
const isList = computed(() => props.widget.type === "list");
const error = ref<string | null>(null);
const loading = ref(false);
let runId = 0;

async function run() {
  const { query } = props.widget;
  const id = ++runId;
  loading.value = true;
  error.value = null;
  try {
    const request = buildQueryRequest({ ...query, range: props.range }, { now: props.now });
    // A list asks only for the rows it shows.
    if (query.view === "events" || query.view === "traces") request.limit = LIST_WIDGET_ROWS;
    const next = await props.limit(() => api.telemetry.query(request));
    if (id !== runId) return;
    calculations.value = next.calculations ?? [];
    result.value = next;
  } catch (err) {
    if (id === runId) error.value = getApiError("The query failed.", err).message;
  } finally {
    if (id === runId) loading.value = false;
  }
}

watch(() => [props.widget.query, props.range, props.now], run, { immediate: true, deep: true });

// Every widget asks for the same window (the dashboard's range at its shared "now"), so the dashboard
// sends one markers request however many widgets it has.
const { markers } = useMarkers(() => (props.widget.type === "timeseries" || props.widget.type === "stacked" ? resolveTimeframe(props.range, props.now) : null));

const title = computed(() => props.widget.title || "Untitled");
// The widget's query over the dashboard's range: Open in Explorer and the chart's Share menu both use it.
const shareQuery = computed(() => ({ ...props.widget.query, range: props.range }));
const exploreQuery = computed(() => encodeExplorerQuery(shareQuery.value));
const expandOpen = ref(false);
const menu = computed(() => [
  [
    { label: "Edit…", icon: PencilIcon, onSelect: () => emit("edit") },
    { label: "Open in Explorer", icon: ChartLineIcon, onSelect: () => void navigateTo(wp({ path: "/explore", query: { q: exploreQuery.value } })) },
    // Only a saved widget has an id a public link can point at; a list shows events, which public links do not.
    ...(props.widget.id && !isList.value ? [{ label: "Embed…", icon: CodeXmlIcon, onSelect: () => emit("embed") }] : []),
  ],
]);

const typeItems = computed(() => chartTypesFor(props.widget.query).map((value): { label: string; value: WidgetType } => ({ label: WIDGET_TYPE_LABELS[value], value })));
const widthItems = WIDGET_WIDTHS.map((value) => ({ label: WIDGET_WIDTH_LABELS[value], value }));
const type = computed({ get: () => props.widget.type, set: (value: WidgetType) => emit("change", { type: value }) });
const width = computed({ get: () => props.widget.width, set: (value: WidgetWidth) => emit("change", { width: value }) });
const customTitle = computed({ get: () => props.widget.title, set: (value: string) => emit("change", { title: value }) });
</script>

<template>
  <!-- Square and borderless: the dashboard's grid draws the hairlines shared with the neighbours. Every widget is
       the same height, so the rows line up; what does not fit (a long table, a list) scrolls inside it. -->
  <section class="flex h-[26rem] min-w-0 flex-col gap-3 p-4" :class="{ 'outline-1 -outline-offset-4 outline-dashed outline-(--ui-border-accented)': editing }" :aria-label="title">
    <header class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <UInput v-if="editing" v-model="customTitle" placeholder="Title" maxlength="120" size="sm" variant="ghost" class="-ml-2.5 w-full" aria-label="Widget title" />
        <h2 v-else class="truncate text-sm font-medium text-(--ui-text-highlighted)">{{ title }}</h2>
      </div>
      <div class="flex shrink-0 items-center gap-0.5">
        <template v-if="editing">
          <Button variant="ghost" size="icon-xs" aria-label="Edit query" @click="emit('edit')"><Icon :icon="PencilIcon" /></Button>
          <Button variant="ghost" size="icon-xs" aria-label="Move left" :disabled="first" @click="emit('move', -1)"><Icon :icon="ArrowLeftIcon" /></Button>
          <Button variant="ghost" size="icon-xs" aria-label="Move right" :disabled="last" @click="emit('move', 1)"><Icon :icon="ArrowRightSmallIcon" /></Button>
          <Button variant="ghost" size="icon-xs" aria-label="Remove widget" @click="emit('remove')"><Icon :icon="TrashIcon" /></Button>
        </template>
        <UTooltip v-if="!editing" text="Expand">
          <Button variant="ghost" size="icon-xs" aria-label="Expand widget" @click="expandOpen = true"><Icon :icon="ArrowExpand01Icon" /></Button>
        </UTooltip>
        <UDropdownMenu v-if="!editing" :items="menu" :content="{ align: 'end', side: 'bottom', sideOffset: 6 }">
          <Button variant="ghost" size="icon-xs" aria-label="Widget actions"><Icon :icon="EllipsisIcon" /></Button>
        </UDropdownMenu>
      </div>
    </header>

    <div v-if="editing" class="grid grid-cols-2 gap-2">
      <USelect v-if="!isList" v-model="type" :items="typeItems" size="sm" aria-label="Show as" />
      <USelect v-model="width" :items="widthItems" size="sm" aria-label="Width" />
    </div>

    <!-- A list scrolls inside the widget, edge to edge like a table in Explorer. -->
    <div v-if="isList" class="-mx-4 -mb-4 min-h-0 flex-1 overflow-y-auto border-t border-(--ui-border) transition-opacity" :class="{ 'opacity-60': loading && !!result }">
      <p v-if="error" class="flex h-40 items-center justify-center px-3 text-center text-sm text-(--ui-error)">{{ error }}</p>
      <ListWidget v-else :query="shareQuery" :result="result" />
    </div>
    <div v-else class="relative flex min-h-0 flex-1 flex-col overflow-y-auto transition-opacity" :class="{ 'opacity-60': loading && !!calculations }">
      <p v-if="error" class="flex h-40 items-center justify-center px-3 text-center text-sm text-(--ui-error)">{{ error }}</p>
      <WidgetChart v-else :type="widget.type" :calculations="calculations" :markers="markers" :share-query="shareQuery" :share-title="title" fill />
    </div>
    <WidgetExpandModal
      v-model:open="expandOpen"
      :title="title"
      :type="widget.type"
      :calculations="calculations"
      :result="result"
      :markers="markers"
      :share-query="shareQuery"
      :explore-href="wp(`/explore?q=${exploreQuery}`)"
    />
  </section>
</template>

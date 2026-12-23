<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import TelemetryExplorer from "~/components/telemetry/TelemetryExplorer.vue";
import SavedQueriesMenu from "~/components/library/SavedQueriesMenu.vue";
import { useApi } from "~/composables/useApi";
import { type SavedQuery, WIDGET_WIDTHS, type WidgetDraft, type WidgetType, type WidgetWidth } from "~/utils/api-types";
import { canPinToDashboard, chartTypesFor, defaultWidgetTitle, suggestWidget, WIDGET_TYPE_LABELS, WIDGET_WIDTH_LABELS } from "~/utils/dashboards";
import { defaultExplorerQuery, type ExplorerQuery } from "~/utils/telemetry/query";

// Builds a widget's query in an explorer of its own, inside the dashboard: a new widget, or an existing
// one's query. The explorer keeps its query here, not in the URL, so Explorer is not touched.
const props = defineProps<{ widget: WidgetDraft | null; dashboardName: string; maxDays?: number; busy?: boolean }>();
const emit = defineEmits<{ save: [widget: WidgetDraft] }>();
const open = defineModel<boolean>("open", { required: true });

const api = useApi();

const copy = (query: ExplorerQuery): ExplorerQuery => JSON.parse(JSON.stringify(query));

const query = ref<ExplorerQuery>(defaultExplorerQuery());
const title = ref("");
const type = ref<WidgetType>("timeseries");
const width = ref<WidgetWidth>(6);
// Until someone sets them, the title and the chart follow the query.
const titleTouched = ref(false);
const shapeTouched = ref(false);
// A new key each time it opens, so the explorer starts over from the widget's query.
const session = ref(0);
const explorer = ref<{ draft: ExplorerQuery } | null>(null);

const library = ref<SavedQuery[] | null>(null);
const libraryFailed = ref(false);
async function loadLibrary() {
  libraryFailed.value = false;
  try {
    library.value = await api.queries.list();
  } catch {
    libraryFailed.value = true;
  }
}

watch(open, (isOpen) => {
  if (!isOpen) return;
  const widget = props.widget;
  query.value = copy(widget?.query ?? defaultExplorerQuery());
  title.value = widget?.title ?? defaultWidgetTitle(query.value);
  type.value = widget?.type ?? suggestWidget(query.value).type;
  width.value = widget?.width ?? suggestWidget(query.value).width;
  titleTouched.value = !!widget;
  shapeTouched.value = !!widget;
  session.value += 1;
  void loadLibrary();
});

// What the builder holds now, whether or not it has been run.
const current = computed(() => explorer.value?.draft ?? query.value);

watch(current, (next) => {
  if (!titleTouched.value) title.value = defaultWidgetTitle(next);
  const suggested = suggestWidget(next);
  if (!shapeTouched.value) {
    type.value = suggested.type;
    width.value = suggested.width;
    return;
  }
  // Even once set, the type follows the view: any view but Visualisation is a list, and leaving a list
  // picks a chart again.
  if (next.view !== "calculations") type.value = "list";
  else if (type.value === "list" || !chartTypesFor(next).includes(type.value)) type.value = suggested.type;
});

function startFrom(saved: SavedQuery) {
  query.value = copy(saved.query);
  if (!titleTouched.value) {
    title.value = saved.name;
    titleTouched.value = true;
  }
}

const typeItems = computed(() => chartTypesFor(current.value).map((value): { label: string; value: WidgetType } => ({ label: WIDGET_TYPE_LABELS[value], value })));
const widthItems = WIDGET_WIDTHS.map((value) => ({ label: WIDGET_WIDTH_LABELS[value], value }));
const typeModel = computed({
  get: () => type.value,
  set: (value: WidgetType) => {
    type.value = value;
    shapeTouched.value = true;
  },
});
const widthModel = computed({
  get: () => width.value,
  set: (value: WidgetWidth) => {
    width.value = value;
    shapeTouched.value = true;
  },
});
const titleModel = computed({
  get: () => title.value,
  set: (value: string) => {
    title.value = value;
    titleTouched.value = true;
  },
});

const pinnable = computed(() => canPinToDashboard(current.value));
const problem = computed(() => {
  if (!pinnable.value) return "Fill in every calculation first.";
  if (!title.value.trim()) return "Give the widget a title.";
  return null;
});

function save() {
  if (problem.value) return;
  emit("save", { ...(props.widget?.id ? { id: props.widget.id } : {}), title: title.value.trim(), type: type.value, width: width.value, query: copy(current.value) });
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="widget ? `Edit “${widget.title}”` : 'Add widget'"
    :description="`On “${dashboardName}”. The widget keeps its own copy of this query and runs it over the dashboard's time range.`"
    :ui="{ content: 'sm:max-w-[min(1400px,95vw)] h-[90vh]', body: 'flex min-h-0 flex-1 flex-col gap-4 p-0 sm:p-0' }"
  >
    <template #body>
      <div class="flex flex-wrap items-end gap-3 px-4 pt-4 sm:px-6">
        <div class="flex min-w-56 flex-1 flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="widget-editor-title">Title</label>
          <Input id="widget-editor-title" v-model="titleModel" maxlength="120" placeholder="Errors by service" />
        </div>
        <div class="flex w-40 flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)">Show as</label>
          <USelect v-if="type !== 'list'" v-model="typeModel" :items="typeItems" class="w-full" />
          <!-- Requests, traces, patterns and raw data show as a list of their latest rows. -->
          <USelect v-else :model-value="'list'" :items="[{ label: 'List', value: 'list' }]" disabled class="w-full" />
        </div>
        <div class="flex w-32 flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)">Width</label>
          <USelect v-model="widthModel" :items="widthItems" class="w-full" />
        </div>
        <SavedQueriesMenu :queries="library" :failed="libraryFailed" :active="null" :modified="false" @open="startFrom" @retry="loadLibrary" />
      </div>
      <TelemetryExplorer :key="session" ref="explorer" v-model:query="query" class="border-t border-(--ui-border)" standalone :max-days="maxDays" />
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-3">
        <p v-if="problem" class="mr-auto text-sm text-(--ui-text-muted)">{{ problem }}</p>
        <Button variant="secondary" @click="open = false">Cancel</Button>
        <Button :loading="busy" :disabled="!!problem" @click="save">{{ widget ? "Save widget" : "Add widget" }}</Button>
      </div>
    </template>
  </UModal>
</template>

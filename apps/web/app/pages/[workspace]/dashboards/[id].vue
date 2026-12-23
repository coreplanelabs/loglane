<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import DashboardWidget from "~/components/dashboards/DashboardWidget.vue";
import WidgetEditorModal from "~/components/dashboards/WidgetEditorModal.vue";
import TimeframePicker from "~/components/telemetry/TimeframePicker.vue";
import NameModal from "~/components/library/NameModal.vue";
import ShareDashboardModal from "~/components/shares/ShareDashboardModal.vue";
import EmbedWidgetModal from "~/components/shares/EmbedWidgetModal.vue";
import { useApi } from "~/composables/useApi";
import { useBreadcrumbLabel } from "~/composables/useBreadcrumbs";
import { useSettings } from "~/composables/useSettings";
import { type Dashboard, getApiError, type WidgetDraft } from "~/utils/api-types";
import { createLimiter, moveWidget, WIDGET_SPAN_CLASS } from "~/utils/dashboards";
import { AlertCircleIcon, EllipsisIcon, LayoutDashboardIcon, PencilIcon, PlusIcon, RefreshIcon, Share08Icon } from "~/utils/icons";
import { DEFAULT_RANGE, type TimeRange } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });

const route = useRoute();
const router = useRouter();
const api = useApi();
const toast = useToast();
const { settings, load: loadSettings } = useSettings();

const id = computed(() => String(route.params.id));
const dashboard = ref<Dashboard | null>(null);
const failed = ref<string | null>(null);

useSeoMeta({ title: () => (dashboard.value ? `${dashboard.value.name} · Loglane` : "Dashboard · Loglane") });
useBreadcrumbLabel(() => dashboard.value?.name);

async function load() {
  try {
    dashboard.value = await api.dashboards.get(id.value);
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the dashboard.", error).message;
  }
}
onMounted(() => {
  void load();
  void loadSettings();
});

// ---------- time range: in the URL, else the range picked last on any page, else the dashboard's default, else the last hour ----------

// The range picked last on any page wins over the dashboard's default, so the range follows the user between pages.
const { range, applyRange: applyPageRange } = usePageTimeRange({ fallback: () => dashboard.value?.defaultRange ?? DEFAULT_RANGE, maxDays: () => settings.value?.maxQueryDays });
// Every widget resolves a relative range against the same moment, so their windows line up.
const now = ref(Date.now());
const limit = createLimiter(4);

function applyRange(next: TimeRange) {
  now.value = Date.now();
  applyPageRange(next);
}
// A span dragged on one of the page's charts becomes its range.
provideChartZoom((from, to) => applyRange({ kind: "absolute", from, to }));
const refresh = () => (now.value = Date.now());

// ---------- editing: a draft of the widgets, saved in one go ----------

const editing = computed(() => route.query.edit === "1");
const draft = ref<WidgetDraft[]>([]);
const busy = ref(false);

watch(
  [editing, dashboard],
  ([isEditing, current]) => {
    if (isEditing && current) draft.value = current.widgets.map((widget) => ({ ...widget }));
  },
  { immediate: true },
);

const widgets = computed<WidgetDraft[]>(() => (editing.value ? draft.value : (dashboard.value?.widgets ?? [])));
const changed = computed(() => editing.value && !!dashboard.value && JSON.stringify(draft.value) !== JSON.stringify(dashboard.value.widgets));
const untitled = computed(() => draft.value.some((widget) => !widget.title.trim()));

const setEditing = (on: boolean) => router.replace({ query: { ...route.query, edit: on ? "1" : undefined } });

function cancelEdit() {
  draft.value = (dashboard.value?.widgets ?? []).map((widget) => ({ ...widget }));
  void setEditing(false);
}

function changeWidget(index: number, patch: Partial<WidgetDraft>) {
  draft.value = draft.value.map((widget, at) => (at === index ? { ...widget, ...patch } : widget));
}
const removeWidget = (index: number) => (draft.value = draft.value.filter((_, at) => at !== index));
const move = (index: number, delta: -1 | 1) => (draft.value = moveWidget(draft.value, index, delta));

async function save(patch: Partial<Pick<Dashboard, "name" | "description" | "defaultRange">> & { widgets?: WidgetDraft[] }, fallback: string) {
  const base = dashboard.value;
  if (!base) return null;
  busy.value = true;
  try {
    const next = await api.dashboards.update(base.id, { version: base.version, ...patch });
    dashboard.value = next;
    return next;
  } catch (error) {
    const { message, status } = getApiError(fallback, error);
    toast.add({ title: message, color: "error", actions: status === 409 ? [{ label: "Reload", onClick: () => void load() }] : undefined });
    return null;
  } finally {
    busy.value = false;
  }
}

async function saveWidgets() {
  if (await save({ widgets: draft.value }, "Loglane could not save the dashboard.")) await setEditing(false);
}

// ---------- adding a widget, or changing one's query, in the widget editor ----------

const editorOpen = ref(false);
// The index of the widget being edited; null while adding one.
const editorIndex = ref<number | null>(null);
const editorWidget = computed(() => (editorIndex.value === null ? null : (widgets.value[editorIndex.value] ?? null)));

function addWidget() {
  editorIndex.value = null;
  editorOpen.value = true;
}

function editWidget(index: number) {
  editorIndex.value = index;
  editorOpen.value = true;
}

// While editing the layout the widget joins the draft, saved with the rest. Otherwise it is saved now.
async function commitWidget(widget: WidgetDraft) {
  const index = editorIndex.value;
  const place = (list: WidgetDraft[]) => (index === null ? [...list, widget] : list.map((entry, at) => (at === index ? widget : entry)));
  if (editing.value) {
    draft.value = place(draft.value);
    editorOpen.value = false;
    return;
  }
  const base = dashboard.value;
  if (!base) return;
  if (await save({ widgets: place(base.widgets) }, index === null ? "Loglane could not add the widget." : "Loglane could not save the widget.")) editorOpen.value = false;
}

// ---------- rename, default range, delete ----------

const renameOpen = ref(false);
const deleteOpen = ref(false);

// ---------- public links: the whole dashboard, or one widget as an embed ----------

const shareOpen = ref(false);
const embedOpen = ref(false);
const embedTarget = ref<{ id: string; title: string } | null>(null);
function embedWidget(widget: WidgetDraft) {
  if (!widget.id) return;
  embedTarget.value = { id: widget.id, title: widget.title || "Untitled" };
  embedOpen.value = true;
}

async function rename(value: { name: string; description: string | null }) {
  if (await save(value, "Loglane could not rename the dashboard.")) renameOpen.value = false;
}

async function useRangeAsDefault() {
  if (await save({ defaultRange: range.value }, "Loglane could not save the default range.")) toast.add({ title: "This range is now the dashboard's default" });
}

async function confirmDelete() {
  busy.value = true;
  try {
    await api.dashboards.remove(id.value);
    deleteOpen.value = false;
    await navigateTo(wp("/dashboards"));
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete the dashboard.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}

// The header keeps to the range, refresh, Edit and this menu; adding a widget is also a button while editing.
const menu = computed(() => [
  [{ label: "Add widget…", onSelect: () => addWidget() }],
  [
    {
      label: "Edit name and description…",
      onSelect: () => {
        renameOpen.value = true;
      },
    },
    { label: "Use this range as the default", onSelect: () => void useRangeAsDefault() },
  ],
  [
    {
      label: "Delete…",
      color: "error" as const,
      onSelect: () => {
        deleteOpen.value = true;
      },
    },
  ],
]);
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader :title="dashboard?.name ?? 'Dashboard'" :description="dashboard?.description ?? undefined" bordered>
      <template v-if="dashboard && !editing" #meta>
        <button v-if="!dashboard.description" type="button" class="text-xs text-(--ui-text-dimmed) hover:text-(--ui-text-highlighted)" @click="renameOpen = true">Add a description</button>
        <span class="inline-flex items-center gap-1">
          Changed <Timestamp :date="dashboard.updatedAt" format="relative" action="Changed" /> by
          <PersonName :user-id="dashboard.lastEditedBy ?? dashboard.createdBy" :avatar="false" />
        </span>
      </template>
      <template v-if="dashboard" #actions>
        <template v-if="editing">
          <Button variant="secondary" size="sm" @click="addWidget"><Icon :icon="PlusIcon" />Add widget</Button>
          <Button variant="ghost" size="sm" @click="cancelEdit">Cancel</Button>
          <UTooltip :text="untitled ? 'Every widget needs a title' : undefined" :disabled="!untitled">
            <Button size="sm" :loading="busy" :disabled="!changed || untitled" @click="saveWidgets">Save</Button>
          </UTooltip>
        </template>
        <template v-else>
          <TimeframePicker :range="range" :max-days="settings?.maxQueryDays" @apply="applyRange" />
          <UTooltip text="Refresh">
            <Button variant="ghost" size="icon-sm" aria-label="Refresh" @click="refresh"><Icon :icon="RefreshIcon" /></Button>
          </UTooltip>
          <Button variant="secondary" size="sm" @click="setEditing(true)"><Icon :icon="PencilIcon" />Edit</Button>
          <UDropdownMenu :items="menu" :content="{ align: 'end', side: 'bottom', sideOffset: 8 }">
            <Button variant="ghost" size="icon-sm" aria-label="Dashboard actions"><Icon :icon="EllipsisIcon" /></Button>
          </UDropdownMenu>
        </template>
      </template>
    </PageHeader>
    <!-- Share lives in the top bar beside the breadcrumb, as on every page that can be shared. -->
    <Teleport v-if="dashboard && !editing" to="#breadcrumb-actions" defer>
      <Button variant="ghost" size="sm" @click="shareOpen = true"><Icon :icon="Share08Icon" />Share</Button>
    </Teleport>

    <div v-if="failed" class="flex flex-col items-start gap-3 border-b border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">
      <p>{{ failed }}</p>
      <Button variant="secondary" size="sm" @click="load">Try again</Button>
    </div>
    <!-- Widgets edge to edge: no gaps, one shared hairline between neighbours, the last line clipped at the window's edge. -->
    <div v-else-if="!dashboard" class="shrink-0 overflow-hidden" aria-busy="true">
      <div class="-mr-px grid grid-cols-1 lg:grid-cols-12">
        <div v-for="n in 2" :key="n" class="flex min-h-64 flex-col gap-3 border-r border-b border-(--ui-border) p-4 lg:col-span-6">
          <USkeleton class="h-4 w-40" />
          <USkeleton class="w-full flex-1" />
        </div>
      </div>
    </div>
    <div v-else-if="widgets.length === 0" class="flex flex-col items-center gap-3 border-b border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="LayoutDashboardIcon" class="size-8 text-(--ui-text-dimmed)" />
      <p class="text-sm font-medium text-(--ui-text-highlighted)">This dashboard is empty</p>
      <p class="max-w-sm text-sm text-(--ui-text-muted)">Build a calculation query and show it as a chart, a number or a table.</p>
      <Button size="sm" variant="secondary" @click="addWidget"><Icon :icon="PlusIcon" />Add widget</Button>
    </div>
    <div v-else class="shrink-0 overflow-hidden">
      <div class="-mr-px grid grid-cols-1 lg:grid-cols-12">
        <DashboardWidget
          v-for="(widget, index) in widgets"
          :key="widget.id ?? `new-${index}`"
          class="border-r border-b border-(--ui-border)"
          :class="WIDGET_SPAN_CLASS[widget.width]"
          :widget="widget"
          :range="range"
          :now="now"
          :editing="editing"
          :first="index === 0"
          :last="index === widgets.length - 1"
          :limit="limit"
          @change="(patch) => changeWidget(index, patch)"
          @move="(delta) => move(index, delta)"
          @remove="removeWidget(index)"
          @edit="editWidget(index)"
          @embed="embedWidget(widget)"
        />
      </div>
    </div>

    <WidgetEditorModal
      v-if="dashboard"
      v-model:open="editorOpen"
      :widget="editorWidget"
      :dashboard-name="dashboard.name"
      :max-days="settings?.maxQueryDays"
      :busy="busy"
      @save="commitWidget"
    />

    <ShareDashboardModal v-if="dashboard" v-model:open="shareOpen" :dashboard-id="dashboard.id" :dashboard-name="dashboard.name" />
    <EmbedWidgetModal v-if="dashboard && embedTarget" v-model:open="embedOpen" :dashboard-id="dashboard.id" :widget="embedTarget" />

    <NameModal
      v-model:open="renameOpen"
      title="Edit dashboard"
      submit-label="Save"
      :busy="busy"
      :initial-name="dashboard?.name"
      :initial-description="dashboard?.description"
      @submit="rename"
    />

    <UModal v-model:open="deleteOpen" :title="`Delete “${dashboard?.name}”?`" :icon="AlertCircleIcon">
      <template #body>
        <p class="text-sm text-(--ui-text-muted)">The dashboard and its widgets are deleted for everyone. Saved queries are not affected. This cannot be undone.</p>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <Button variant="secondary" @click="deleteOpen = false">Cancel</Button>
          <Button variant="destructive" :loading="busy" @click="confirmDelete">Delete</Button>
        </div>
      </template>
    </UModal>
  </div>
</template>

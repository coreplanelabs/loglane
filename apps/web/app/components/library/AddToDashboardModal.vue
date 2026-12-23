<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useApi } from "~/composables/useApi";
import { type Dashboard, getApiError, WIDGET_WIDTHS, type WidgetType, type WidgetWidth } from "~/utils/api-types";
import { chartTypesFor, newWidget, WIDGET_TYPE_LABELS, WIDGET_WIDTH_LABELS } from "~/utils/dashboards";
import type { ExplorerQuery } from "~/utils/telemetry/query";
const wp = useWorkspacePath();

// Puts a copy of the explorer's query on a dashboard as a widget. The query does not need saving first,
// and the widget keeps its copy whatever later happens to a saved query of the same name.
const props = defineProps<{ query: ExplorerQuery; savedName?: string | null }>();
const open = defineModel<boolean>("open", { required: true });

const api = useApi();
const toast = useToast();
const NEW = "__new";

const dashboards = ref<Dashboard[]>([]);
const target = ref<string>(NEW);
const dashboardName = ref("");
const title = ref("");
const type = ref<WidgetType>("timeseries");
const width = ref<WidgetWidth>(6);
const busy = ref(false);

watch(open, async (isOpen) => {
  if (!isOpen) return;
  const suggested = newWidget(props.query, props.savedName);
  type.value = suggested.type;
  width.value = suggested.width;
  title.value = suggested.title;
  dashboardName.value = "";
  dashboards.value = await api.dashboards.list().catch(() => []);
  target.value = dashboards.value[0]?.id ?? NEW;
});

const targetItems = computed(() => [...dashboards.value.map((d) => ({ label: d.name, value: d.id })), { label: "New dashboard…", value: NEW }]);
const typeItems = computed(() => chartTypesFor(props.query).map((value): { label: string; value: WidgetType } => ({ label: WIDGET_TYPE_LABELS[value], value })));
const widthItems = WIDGET_WIDTHS.map((value) => ({ label: WIDGET_WIDTH_LABELS[value], value }));
const ready = computed(() => !!title.value.trim() && (target.value !== NEW || !!dashboardName.value.trim()));

async function submit() {
  if (!ready.value) return;
  busy.value = true;
  try {
    const widget = { ...newWidget(props.query), title: title.value.trim(), type: type.value, width: width.value };
    let dashboardId: string;
    if (target.value === NEW) {
      dashboardId = (await api.dashboards.create({ name: dashboardName.value.trim(), widgets: [widget] })).id;
    } else {
      const current = await api.dashboards.get(target.value);
      dashboardId = (await api.dashboards.update(current.id, { version: current.version, widgets: [...current.widgets, widget] })).id;
    }
    open.value = false;
    toast.add({ title: "Added to the dashboard", actions: [{ label: "Open", onClick: () => void navigateTo(wp(`/dashboards/${dashboardId}`)) }] });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not add the query to the dashboard.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <UModal v-model:open="open" title="Add to a dashboard" description="The widget keeps a copy of this query and runs it over the dashboard's time range.">
    <template #body>
      <form id="add-to-dashboard" class="flex flex-col gap-3" @submit.prevent="submit">
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="add-widget-title">Widget title</label>
          <Input id="add-widget-title" v-model="title" maxlength="120" autofocus placeholder="Errors by service" />
        </div>
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)">Dashboard</label>
          <USelect v-model="target" :items="targetItems" class="w-full" />
          <Input v-if="target === NEW" v-model="dashboardName" maxlength="120" placeholder="New dashboard name" aria-label="New dashboard name" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)">Show as</label>
            <USelect v-if="type !== 'list'" v-model="type" :items="typeItems" class="w-full" />
            <!-- Requests, traces, patterns and raw data show as a list of their latest rows. -->
            <USelect v-else :model-value="'list'" :items="[{ label: 'List', value: 'list' }]" disabled class="w-full" />
          </div>
          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)">Width</label>
            <USelect v-model="width" :items="widthItems" class="w-full" />
          </div>
        </div>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <Button variant="secondary" @click="open = false">Cancel</Button>
        <Button type="submit" form="add-to-dashboard" :loading="busy" :disabled="!ready">Add</Button>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import WidgetChart from "~/components/dashboards/WidgetChart.vue";
import WidgetExpandModal from "~/components/dashboards/WidgetExpandModal.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { ArrowExpand01Icon } from "~/utils/icons";
import { usePublicShareApi } from "~/composables/api/shares";
import type { PublicWidget } from "~/utils/shares-types";
import type { TelemetryCalculation } from "~/utils/telemetry/results";

// One widget of a public link: asks the public data endpoint for its results (the server runs the
// widget's stored query) and draws them. `tick` changes on every refresh.
const props = defineProps<{
  token: string;
  widget: PublicWidget;
  last: string;
  tick: number;
  bare?: boolean;
  chartHeight?: number;
  limit: <T>(task: () => Promise<T>) => Promise<T>;
}>();

const api = usePublicShareApi();
const calculations = ref<TelemetryCalculation[] | null>(null);
const error = ref<string | null>(null);
const loading = ref(false);
let runId = 0;

function messageOf(err: unknown): string {
  const status = (err as { statusCode?: number; response?: { status?: number } }).response?.status ?? (err as { statusCode?: number }).statusCode;
  if (status === 429) return "Too many requests. This chart tries again shortly.";
  if (status === 404) return "This link does not exist or has been disabled.";
  return "This chart could not be loaded.";
}

async function run() {
  const id = ++runId;
  loading.value = true;
  try {
    const result = await props.limit(() => api.widgetData(props.token, props.widget.id, props.last));
    if (id !== runId) return;
    calculations.value = result.calculations;
    error.value = null;
  } catch (err) {
    if (id === runId) error.value = messageOf(err);
  } finally {
    if (id === runId) loading.value = false;
  }
}

// A list shows individual events, which a public link does not: it draws a placeholder and asks for nothing.
const isList = computed(() => props.widget.type === "list");
watch(
  () => [props.last, props.tick, props.widget.id],
  () => {
    if (!isList.value) void run();
  },
  { immediate: true },
);
const expandOpen = ref(false);
</script>

<template>
  <div v-if="bare" class="h-full transition-opacity" :class="{ 'opacity-60': loading && !!calculations }">
    <p v-if="isList" class="text-sm text-(--ui-text-muted)">Lists of events are not shown on public links.</p>
    <p v-else-if="error && !calculations" class="text-sm text-(--ui-text-muted)">{{ error }}</p>
    <WidgetChart v-else :type="widget.type" :calculations="calculations" :chart-height="chartHeight" />
  </div>
  <!-- Square and borderless: the page's grid draws the hairlines shared with the neighbours. -->
  <section v-else class="flex h-[26rem] min-w-0 flex-col gap-3 p-4" :aria-label="widget.title">
    <header class="flex items-start justify-between gap-2">
      <h2 class="truncate text-sm font-medium text-(--ui-text-highlighted)">{{ widget.title }}</h2>
      <UTooltip v-if="!isList" text="Expand">
        <Button variant="ghost" size="icon-xs" class="shrink-0" aria-label="Expand widget" @click="expandOpen = true"><Icon :icon="ArrowExpand01Icon" /></Button>
      </UTooltip>
    </header>
    <div class="relative flex min-h-0 flex-1 flex-col overflow-y-auto transition-opacity" :class="{ 'opacity-60': loading && !!calculations }">
      <p v-if="isList" class="flex h-40 items-center justify-center px-3 text-center text-sm text-(--ui-text-muted)">Lists of events are not shown on public links.</p>
      <p v-else-if="error && !calculations" class="flex h-40 items-center justify-center px-3 text-center text-sm text-(--ui-error)">{{ error }}</p>
      <WidgetChart v-else :type="widget.type" :calculations="calculations" :chart-height="chartHeight" fill />
    </div>
    <WidgetExpandModal v-model:open="expandOpen" :title="widget.title" :type="widget.type" :calculations="calculations" />
  </section>
</template>

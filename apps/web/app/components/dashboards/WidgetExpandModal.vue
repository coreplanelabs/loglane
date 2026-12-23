<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import ListWidget from "./ListWidget.vue";
import WidgetChart from "./WidgetChart.vue";
import { CHART_TYPES, type WidgetType } from "~/utils/api-types";
import { chartTypesFor, WIDGET_TYPE_LABELS } from "~/utils/dashboards";
import { ChartLineIcon, XIcon } from "~/utils/icons";
import type { Marker } from "~/utils/markers-types";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import type { TelemetryCalculation, TelemetryQueryResult } from "~/utils/telemetry/results";

// A widget, large: the same results drawn across the window, with a switch to
// see them as another type (for this window only, the widget keeps its own). Members can open the query
// in Explorer; a public page passes no `exploreHref`.
const props = defineProps<{
  title: string;
  type: WidgetType;
  calculations: TelemetryCalculation[] | null;
  // A list widget's rows (with `shareQuery`, the query that found them).
  result?: TelemetryQueryResult | null;
  markers?: Marker[];
  shareQuery?: ExplorerQuery;
  exploreHref?: string;
}>();
const open = defineModel<boolean>("open", { required: true });

const shownType = ref<WidgetType>(props.type);
watch(open, (isOpen) => {
  if (isOpen) shownType.value = props.type;
});
// Heatmap only for a query that calculates one; a public page has no query, so it offers every chart.
const typeItems = computed(() =>
  (props.shareQuery ? chartTypesFor(props.shareQuery) : CHART_TYPES).map((value): { label: string; value: WidgetType } => ({ label: WIDGET_TYPE_LABELS[value], value })),
);
const height = ref(420);
onMounted(() => (height.value = Math.max(320, Math.round(window.innerHeight * 0.68))));
</script>

<template>
  <UModal v-model:open="open" :title="title" :ui="{ content: 'max-w-[min(96vw,1600px)]', header: 'py-3' }">
    <!-- One row: the title, then how to draw it and close. The chart's own Share menu stays on the widget. -->
    <template #header>
      <div class="flex w-full items-center justify-between gap-3">
        <h2 class="truncate text-base font-semibold text-(--ui-text-highlighted)">{{ title }}</h2>
        <div class="flex shrink-0 items-center gap-2">
          <USelect v-if="type !== 'list'" v-model="shownType" :items="typeItems" size="sm" class="w-36" aria-label="Show as" />
          <Button v-if="exploreHref" variant="ghost" size="sm" as="a" :href="exploreHref"><Icon :icon="ChartLineIcon" />Open in Explorer</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Close" @click="open = false"><Icon :icon="XIcon" /></Button>
        </div>
      </div>
    </template>
    <template #body>
      <div :style="{ minHeight: `${height}px` }">
        <ListWidget v-if="type === 'list' && shareQuery" :query="shareQuery" :result="result ?? null" />
        <WidgetChart v-else :type="shownType" :calculations="calculations" :chart-height="height" :markers="markers" :share-query="shareQuery" :share-title="title" no-share />
      </div>
    </template>
  </UModal>
</template>

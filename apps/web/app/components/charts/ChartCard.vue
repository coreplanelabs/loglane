<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { computed, ref, useSlots } from "vue";
import { useElementSize } from "@vueuse/core";
import ChartLegend, { type ChartLegendItem } from "~/components/charts/ChartLegend.vue";
import ChartMarkerToggle from "~/components/charts/ChartMarkerToggle.vue";
import ChartShareMenu from "~/components/charts/ChartShareMenu.vue";
import type { ChartExportData, ChartKind } from "~/utils/chart-share";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import { ArrowExpand01Icon } from "~/utils/icons";
import { Icon } from "~/components/ui/icon";

const props = withDefaults(
  defineProps<{
    title: string;
    description?: string;
    legend?: ChartLegendItem[];
    showLegend?: boolean;
    height?: number;
    expandable?: boolean;
    fill?: boolean;
    /** No frame of its own, for a chart that sits inside another card (a dashboard widget). */
    bare?: boolean;
    /** The chart has markers in its range: the header gets a toggle to show or hide them (`markersShown`). */
    hasMarkers?: boolean;
    /** The query that produces the chart (with its range): Copy link then opens it on /chart. Without one, the link is the page's. */
    shareQuery?: ExplorerQuery;
    /** The chart's name in the link, the JSON and the file names; defaults to `title`. */
    shareTitle?: string;
    /** How /chart draws the chart from the link. */
    shareKind?: ChartKind;
    /** What the chart draws, for Export JSON. With it the card gets a Share menu. */
    shareData?: () => ChartExportData;
  }>(),
  {
    legend: () => [],
    showLegend: undefined,
    height: 300,
    expandable: false,
    fill: false,
    bare: false,
    hasMarkers: false,
    shareQuery: undefined,
    shareTitle: undefined,
    shareKind: "timeseries",
    shareData: undefined,
  },
);
const markersShown = defineModel<boolean>("markersShown", { default: true });

defineSlots<{
  default(props: { width: number; height: number; fill: boolean }): unknown;
  lead?(): unknown;
  actions(): unknown;
}>();

const expanded = ref(false);
const chartArea = ref<HTMLElement | null>(null);
const { width: chartWidth, height: chartAreaHeight } = useElementSize(chartArea);
const chartHeight = computed(() => (props.fill && chartAreaHeight.value > 0 ? Math.floor(chartAreaHeight.value) : props.height));
// One legend entry restates the title, so a lone series hides it unless the chart asks otherwise.
const showLegend = computed(() => props.showLegend ?? props.legend.length > 1);
const slots = useSlots();
const hasHeading = computed(() => !!props.title || !!props.description || props.expandable || !!slots.actions);
// Without a heading (a bare chart in a dashboard widget), the markers toggle and the Share menu sit at the
// end of the legend row.
const shareable = computed(() => !!props.shareData || !!props.shareQuery || !!props.shareTitle);
const toggleInLegendRow = computed(() => (props.hasMarkers || shareable.value) && !hasHeading.value);
const shareName = computed(() => props.shareTitle || props.title || "Chart");
const card = ref<{ $el?: HTMLElement } | null>(null);
const emptyData = (): ChartExportData => ({ kind: props.shareKind, from: Date.now(), to: Date.now(), series: [] });
</script>

<template>
  <UCard
    ref="card"
    as="div"
    variant="subtle"
    :ui="{
      root: [bare ? 'rounded-none ring-0 bg-transparent' : 'rounded-none ring ring-(--ui-border) bg-transparent', fill ? 'flex flex-col flex-1 min-h-0' : ''].join(' '),
      body: [bare ? 'p-0 sm:p-0' : '', fill ? 'flex flex-col flex-1 min-h-0' : ''].join(' '),
    }"
  >
    <div v-if="hasHeading || showLegend || toggleInLegendRow || !!slots.lead" :class="hasHeading || showLegend || !!slots.lead ? 'mb-4' : 'mb-1'">
      <div v-if="hasHeading" class="flex items-start justify-between gap-3" :class="showLegend ? 'mb-3' : ''">
        <div class="min-w-0">
          <h3 v-if="title" class="text-md font-semibold">{{ title }}</h3>
          <p v-if="description" class="text-sm text-(--ui-text-dimmed)">{{ description }}</p>
        </div>
        <div class="ml-auto flex shrink-0 items-center gap-1" data-export-ignore>
          <ChartMarkerToggle v-if="hasMarkers" v-model="markersShown" />
          <ChartShareMenu
            v-if="shareable"
            :title="shareName"
            :kind="shareKind"
            :query="shareQuery"
            :markers="markersShown"
            :data="shareData ?? emptyData"
            :target="() => card?.$el"
          />
          <Button
            v-if="expandable"
            variant="ghost"
            size="icon-xs"
            aria-label="Expand chart"
            @click="expanded = true"
          >
            <Icon :icon="ArrowExpand01Icon" />
          </Button>
          <slot name="actions" />
        </div>
      </div>
      <div v-if="showLegend || toggleInLegendRow || $slots.lead" class="flex items-start gap-3">
        <!-- Before the legend, e.g. a dashboard widget's calculation picker. -->
        <slot name="lead" />
        <ChartLegend v-if="showLegend" :items="legend" class="min-w-0 flex-1" />
        <div v-if="toggleInLegendRow" class="ml-auto flex shrink-0 items-center gap-1" data-export-ignore>
          <ChartMarkerToggle v-if="hasMarkers" v-model="markersShown" />
          <ChartShareMenu
            v-if="shareable"
            :title="shareName"
            :kind="shareKind"
            :query="shareQuery"
            :markers="markersShown"
            :data="shareData ?? emptyData"
            :target="() => card?.$el"
          />
        </div>
      </div>
    </div>

    <div ref="chartArea" :class="fill ? 'flex-1 min-h-0' : ''">
      <slot :width="chartWidth" :height="chartHeight" :fill="fill" />
    </div>

    <UModal v-if="expandable" v-model:open="expanded" :title="title || 'Chart'" fullscreen>
      <template #body>
        <ChartLegend v-if="showLegend" :items="legend" class="mb-4" />
        <slot :width="chartWidth" :height="480" :fill="true" />
      </template>
    </UModal>

  </UCard>
</template>

<style>
.data-chart-vis {
  --vis-tooltip-background-color: none;
  --vis-tooltip-border-color: none;
  --vis-tooltip-text-color: none;
  --vis-tooltip-shadow-color: none;
  --vis-tooltip-backdrop-filter: none;
  --vis-tooltip-padding: 0px;
}
</style>

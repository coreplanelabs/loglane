<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import type { RouteLocationRaw } from "vue-router";
import Quantity from "~/components/Quantity.vue";
import NodeIcon from "~/components/service-map/NodeIcon.vue";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { IconGlyph } from "~/components/ui/icon";
import { formatMs, formatPercent, formatRate, healthOf, mergeTraffic, type ServiceMetric, type ServiceSummary } from "~/utils/services-types";
import { ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON } from "~/utils/table-rows";

// One service as a card: its name, the shape of its traffic over the range, and throughput, error rate and p90 on one
// line. Only errors are coloured, in the chart and in the figures, so a failing service is the one that stands out. Each
// figure opens Explorer on the query behind it; the rest of the card opens the service.
const props = defineProps<{
  service: ServiceSummary;
  to: RouteLocationRaw;
  metricHref: (metric: ServiceMetric) => RouteLocationRaw;
  language?: string;
  query: string;
  items: DropdownMenuItem[][];
}>();
const emit = defineEmits<{ open: [event: MouseEvent] }>();

const WIDTH = 300;
const HEIGHT = 40;
const MAX_POINTS = 30;
const chart = computed(() => {
  const points = mergeTraffic(props.service.series, MAX_POINTS);
  const max = Math.max(1, ...points.map((point) => point.requests));
  const step = points.length > 1 ? WIDTH / (points.length - 1) : WIDTH;
  const y = (value: number) => HEIGHT - 1 - (value / max) * (HEIGHT - 4);
  const line = points.map((point, index) => `${(index * step).toFixed(1)},${y(point.requests).toFixed(1)}`).join(" ");
  const area = points.length ? `0,${HEIGHT} ${line} ${((points.length - 1) * step).toFixed(1)},${HEIGHT}` : "";
  const barWidth = Math.max(1, step * 0.4);
  const errors = points
    .map((point, index) => ({ x: index * step - barWidth / 2, height: point.errors > 0 ? Math.max(2, (point.errors / max) * (HEIGHT - 4)) : 0 }))
    .filter((bar) => bar.height > 0);
  return { line, area, errors, barWidth };
});

const health = computed(() => healthOf(props.service.errorRate));
const errorTone = computed(() => (health.value === "error" ? "text-(--ui-error)" : health.value === "degraded" ? "text-(--ui-warning)" : "text-(--ui-text)"));
const latencyTitle = computed(() => `p50 ${formatMs(props.service.p50)} · p90 ${formatMs(props.service.p90)} · p99 ${formatMs(props.service.p99)}`);
</script>

<template>
  <article
    class="group flex cursor-pointer flex-col overflow-hidden rounded-lg border border-(--ui-border) bg-(--ui-bg) transition-colors hover:border-(--ui-border-accented)"
    @click="emit('open', $event)"
  >
    <header class="flex items-center gap-2 px-4 pt-3">
      <NodeIcon type="service" :name="service.service" :language="language" />
      <NuxtLink :to="to" class="min-w-0 truncate text-sm font-medium text-(--ui-text-highlighted) focus-visible:underline focus-visible:outline-none" @click.stop>
        <HighlightedText :text="service.service" :query="query" />
      </NuxtLink>
      <UTooltip v-if="service.basis === 'all'" text="No entry spans in this range, so these numbers cover all of the service's spans.">
        <span class="shrink-0 text-xs text-(--ui-text-dimmed)">all spans</span>
      </UTooltip>
      <!-- Shown on hover or focus where there is a mouse, always on a touch screen. -->
      <div class="ml-auto shrink-0 transition-opacity pointer-fine:opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-data-[state=open]:opacity-100" @click.stop>
        <UDropdownMenu :items="items" :content="{ align: 'end' }">
          <Button v-bind="ROW_ACTIONS_BUTTON" size="icon-sm" :aria-label="`Actions for ${service.service}`"><IconGlyph :icon="ROW_ACTIONS_ICON" /></Button>
        </UDropdownMenu>
      </div>
      <span class="shrink-0 text-xs text-(--ui-text-dimmed)">
        <Timestamp v-if="service.lastSeenAt" :date="service.lastSeenAt" format="relative" action="Last seen" />
      </span>
    </header>

    <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" preserveAspectRatio="none" class="mt-3 block h-10 w-full" role="img" :aria-label="`Requests and errors of ${service.service}`">
      <polygon v-if="chart.area" :points="chart.area" fill="var(--ui-text-muted)" fill-opacity="0.1" />
      <polyline v-if="chart.line" :points="chart.line" fill="none" stroke="var(--ui-text-dimmed)" stroke-width="1" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
      <rect v-for="(bar, index) in chart.errors" :key="index" :x="bar.x" :y="HEIGHT - bar.height" :width="chart.barWidth" :height="bar.height" fill="var(--ui-error)" />
    </svg>

    <div class="flex flex-wrap items-baseline gap-x-5 gap-y-1 px-4 py-3 text-xs text-(--ui-text-dimmed)">
      <NuxtLink :to="metricHref('requests')" title="Throughput" class="font-mono text-(--ui-text) tabular-nums hover:underline" @click.stop>
        <Quantity :text="formatRate(service.perMinute)" />
      </NuxtLink>
      <NuxtLink :to="metricHref('errors')" class="hover:underline" @click.stop>
        <span class="font-mono tabular-nums" :class="errorTone"><Quantity :text="formatPercent(service.errorRate)" /></span> errors
      </NuxtLink>
      <NuxtLink :to="metricHref('p90')" :title="latencyTitle" class="hover:underline" @click.stop>
        <span class="font-mono text-(--ui-text) tabular-nums"><Quantity :text="formatMs(service.p90)" /></span> p90
      </NuxtLink>
    </div>
  </article>
</template>

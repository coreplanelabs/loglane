<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import type { RouteLocationRaw } from "vue-router";
import Quantity from "~/components/Quantity.vue";
import NodeIcon from "~/components/service-map/NodeIcon.vue";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { IconGlyph } from "~/components/ui/icon";
import { formatMs, formatPercent, formatRate, healthOf, type ServiceMetric, type ServiceSummary } from "~/utils/services-types";
import { ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON } from "~/utils/table-rows";

// One service as a card: its name, one chart of its traffic over the range (a grey area) with its p90 latency
// over it (a blue line on its own scale) and the failed requests drawn in red along the floor, and RPS, error rate and p90 on one line under it. Nothing else is coloured, so the
// failing services are the ones with red in them. Each figure opens Explorer on the query behind it; the rest
// of the card opens the service.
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
const HEIGHT = 64;
const chart = computed(() => {
  const points = props.service.series;
  const max = Math.max(1, ...points.map((point) => point.requests));
  const step = points.length > 1 ? WIDTH / (points.length - 1) : WIDTH;
  const y = (value: number) => HEIGHT - 2 - (value / max) * (HEIGHT - 6);
  const line = points.map((point, index) => `${(index * step).toFixed(1)},${y(point.requests).toFixed(1)}`).join(" ");
  const area = points.length ? `0,${HEIGHT} ${line} ${((points.length - 1) * step).toFixed(1)},${HEIGHT}` : "";
  const barWidth = Math.max(1, step * 0.6);
  const errors = points
    .map((point, index) => ({ x: index * step - barWidth / 2, height: point.errors > 0 ? Math.max(2, (point.errors / max) * (HEIGHT - 6)) : 0 }))
    .filter((bar) => bar.height > 0);
  // Latency on its own scale: its shape over the range, read against the traffic under it. Like the traffic
  // line it runs the whole width, resting on the floor where no request came in.
  const slowest = Math.max(0, ...points.map((point) => point.p90 ?? 0));
  const ly = (value: number) => (slowest > 0 ? HEIGHT - 2 - (value / slowest) * (HEIGHT - 8) : HEIGHT - 2);
  const latency = points.map((point, index) => `${(index * step).toFixed(1)},${ly(point.p90 ?? 0).toFixed(1)}`).join(" ");
  return { line, area, errors, barWidth, latency };
});

const health = computed(() => healthOf(props.service.errorRate));
const errorTone = computed(() => (health.value === "error" ? "text-(--ui-error)" : health.value === "degraded" ? "text-(--ui-warning)" : "text-(--ui-text-highlighted)"));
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
      <span class="ml-auto shrink-0 text-xs text-(--ui-text-dimmed)">
        <Timestamp v-if="service.lastSeenAt" :date="service.lastSeenAt" format="relative" action="Last seen" />
      </span>
      <div class="-mr-1.5 shrink-0" @click.stop>
        <UDropdownMenu :items="items" :content="{ align: 'end' }">
          <Button v-bind="ROW_ACTIONS_BUTTON" size="icon-sm" :aria-label="`Actions for ${service.service}`"><IconGlyph :icon="ROW_ACTIONS_ICON" /></Button>
        </UDropdownMenu>
      </div>
    </header>

    <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" preserveAspectRatio="none" class="mt-2 block h-16 w-full" role="img" :aria-label="`Requests, p90 latency and errors of ${service.service}`">
      <polygon v-if="chart.area" :points="chart.area" fill="var(--ui-text-muted)" fill-opacity="0.08" />
      <polyline v-if="chart.line" :points="chart.line" fill="none" stroke="var(--ui-text-muted)" stroke-width="1.25" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
      <polyline
        v-if="chart.latency"
        :points="chart.latency"
        fill="none"
        stroke="var(--ui-info)"
        stroke-width="1.25"
        stroke-linejoin="round"
        vector-effect="non-scaling-stroke"
      />
      <rect v-for="(bar, index) in chart.errors" :key="index" :x="bar.x" :y="HEIGHT - bar.height" :width="chart.barWidth" :height="bar.height" fill="var(--ui-error)" />
    </svg>

    <div class="grid grid-cols-3 border-t border-(--ui-border)">
      <NuxtLink :to="metricHref('requests')" class="flex flex-col gap-0.5 px-4 py-2.5 hover:bg-(--ui-bg-elevated)/40" @click.stop>
        <span class="font-mono text-sm tabular-nums text-(--ui-text-highlighted)"><Quantity :text="formatRate(service.perMinute)" /></span>
        <span class="flex items-center gap-1.5 text-xs text-(--ui-text-dimmed)"><span class="h-0.5 w-2.5 rounded-full bg-(--ui-text-muted)" aria-hidden="true" />throughput</span>
      </NuxtLink>
      <NuxtLink :to="metricHref('errors')" class="flex flex-col gap-0.5 border-l border-(--ui-border) px-4 py-2.5 hover:bg-(--ui-bg-elevated)/40" @click.stop>
        <span class="font-mono text-sm tabular-nums" :class="errorTone"><Quantity :text="formatPercent(service.errorRate)" /></span>
        <span class="flex items-center gap-1.5 text-xs text-(--ui-text-dimmed)"><span class="h-2 w-1 bg-(--ui-error)" aria-hidden="true" />errors</span>
      </NuxtLink>
      <NuxtLink :to="metricHref('p90')" :title="latencyTitle" class="flex flex-col gap-0.5 border-l border-(--ui-border) px-4 py-2.5 hover:bg-(--ui-bg-elevated)/40" @click.stop>
        <span class="font-mono text-sm tabular-nums text-(--ui-text-highlighted)"><Quantity :text="formatMs(service.p90)" /></span>
        <span class="flex items-center gap-1.5 text-xs text-(--ui-text-dimmed)"><span class="h-0.5 w-2.5 rounded-full bg-(--ui-info)" aria-hidden="true" />p90 latency</span>
      </NuxtLink>
    </div>
  </article>
</template>

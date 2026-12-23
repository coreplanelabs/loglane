<script setup lang="ts">
import { statisticOf } from "~/utils/dashboards";
import { formatValue, type TelemetryCalculation } from "~/utils/telemetry/results";

// One big number (the first calculation over the whole range) with a small line of its series under it.
const props = defineProps<{ calculations: TelemetryCalculation[] }>();
const stat = computed(() => statisticOf(props.calculations));

const points = computed(() => {
  const values = stat.value.series;
  if (values.length < 2) return "";
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  return values.map((value, index) => `${(index / (values.length - 1)) * 100},${30 - ((value - min) / span) * 28 - 1}`).join(" ");
});
</script>

<template>
  <div class="flex h-full flex-col justify-between gap-3 pt-1">
    <div>
      <p class="text-3xl font-semibold tracking-tight font-mono tabular-nums text-(--ui-text-highlighted)">{{ formatValue(stat.value) }}</p>
      <p class="mt-0.5 truncate text-xs text-(--ui-text-muted)">
        {{ stat.alias }}<template v-if="stat.label"> · top: {{ stat.label }}</template>
      </p>
    </div>
    <svg v-if="points" viewBox="0 0 100 30" preserveAspectRatio="none" class="h-10 w-full text-(--ui-data)" aria-hidden="true">
      <polyline :points="points" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" />
    </svg>
  </div>
</template>

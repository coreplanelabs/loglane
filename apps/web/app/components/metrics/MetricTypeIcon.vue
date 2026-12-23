<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import { METRIC_TYPE_EXPLANATIONS, METRIC_TYPE_ICONS, METRIC_TYPE_KEY_LABELS, metricTypeKey } from "~/utils/metrics-list";
import type { MetricInfo } from "~/utils/services-types";

// A metric's type as an icon; hovering it names the type and says what it is.
const props = defineProps<{ metric: Pick<MetricInfo, "type" | "monotonic"> }>();
const key = computed(() => metricTypeKey(props.metric));
</script>

<template>
  <UTooltip :content="{ side: 'right' }" :ui="{ content: 'h-auto max-w-72 flex-col items-start gap-0.5 py-1.5 whitespace-normal' }">
    <span class="inline-flex shrink-0 text-(--ui-text-muted)" :aria-label="METRIC_TYPE_KEY_LABELS[key]"><Icon :icon="METRIC_TYPE_ICONS[key] ?? METRIC_TYPE_ICONS.unknown!" class="size-3.5" /></span>
    <template #content>
      <p class="text-xs font-medium">{{ METRIC_TYPE_KEY_LABELS[key] }}</p>
      <p class="text-xs leading-relaxed text-(--ui-text-muted)">{{ METRIC_TYPE_EXPLANATIONS[key] }}</p>
    </template>
  </UTooltip>
</template>

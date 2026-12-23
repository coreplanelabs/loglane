<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import type { MapNodeMetric } from "~/utils/service-map";

// A node's numbers. The hover card and the side panel both draw this list from `mapNodeMetrics`, so they
// always show the same metrics with the same icons. The hover card (`xs`) lists them as label and value rows;
// the side panel (`sm`) lays the same rows out in two columns, so they take half the height.
withDefaults(defineProps<{ metrics: MapNodeMetric[]; size?: "xs" | "sm" }>(), { size: "xs" });
</script>

<template>
  <dl v-if="size === 'sm'" class="grid grid-cols-2 gap-x-8 gap-y-2.5 text-sm">
    <div v-for="row in metrics" :key="row.key" class="flex min-w-0 items-center justify-between gap-3">
      <dt class="flex min-w-0 items-center gap-1.5 text-(--ui-text-muted)">
        <Icon :icon="row.icon" class="size-4 shrink-0 text-(--ui-text-dimmed)" /><span class="truncate">{{ row.label }}</span>
      </dt>
      <dd class="flex shrink-0 items-center gap-1.5 text-right text-(--ui-text)" :class="row.mono ? 'font-mono tabular-nums' : ''" :style="row.color ? { color: row.color } : undefined">
        <span v-if="row.dot" class="size-1.5 shrink-0 rounded-full" :style="{ backgroundColor: row.dot }" />{{ row.value }}
      </dd>
    </div>
  </dl>
  <dl v-else class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
    <template v-for="row in metrics" :key="row.key">
      <dt class="flex items-center gap-1.5 text-(--ui-text-muted)"><Icon :icon="row.icon" class="size-3.5 shrink-0 text-(--ui-text-dimmed)" />{{ row.label }}</dt>
      <dd class="flex items-center justify-end gap-1.5 text-right text-(--ui-text)" :class="row.mono ? 'font-mono tabular-nums' : ''" :style="row.color ? { color: row.color } : undefined">
        <span v-if="row.dot" class="size-1.5 shrink-0 rounded-full" :style="{ backgroundColor: row.dot }" />{{ row.value }}
      </dd>
    </template>
  </dl>
</template>

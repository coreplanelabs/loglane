<script setup lang="ts">
import ConditionList from "~/components/status/ConditionList.vue";
import type { EndpointResult } from "~/utils/alerts-types";
import { formatTimestamp } from "~/utils/telemetry/results";

// An endpoint's latest checks as a row of bars, oldest first, green when it passed and red when it failed.
// Hovering one says when it ran, how long it took and how each condition went. Slots without a check yet
// are grey, so every card's row is as long. `scaled` draws each bar as tall as its response time.
const props = withDefaults(defineProps<{ results: EndpointResult[]; slots?: number; scaled?: boolean }>(), { slots: 50, scaled: false });

const shown = computed(() => props.results.slice(-props.slots));
const blanks = computed(() => props.slots - shown.value.length);
const slowest = computed(() => Math.max(1, ...shown.value.map((result) => result.responseTimeMs)));
const height = (result: EndpointResult) => (props.scaled ? `${Math.max(8, (result.responseTimeMs / slowest.value) * 100)}%` : "100%");
const summary = computed(() => {
  const failed = shown.value.filter((result) => !result.ok).length;
  return shown.value.length ? `${shown.value.length} latest checks, ${failed} failed` : "No checks yet";
});
</script>

<template>
  <div role="img" :aria-label="summary" class="flex w-full items-end gap-0.5" :class="scaled ? 'h-20' : 'h-7'">
    <span v-for="blank in blanks" :key="`blank-${blank}`" class="h-full min-w-0 flex-1 rounded-[2px] bg-(--ui-bg-elevated)" :class="scaled && 'opacity-50'" />
    <UTooltip v-for="result in shown" :key="result.at" :delay-duration="0" :ui="{ content: 'h-auto max-w-96 p-3' }">
      <span class="flex h-full min-w-0 flex-1 items-end">
        <span class="w-full rounded-[2px] transition-opacity hover:opacity-70" :class="result.ok ? 'bg-(--ui-success)' : 'bg-(--ui-error)'" :style="{ height: height(result) }" />
      </span>
      <template #content>
        <div class="flex min-w-0 flex-col gap-2 text-xs">
          <p class="flex justify-between gap-6 text-(--ui-text-muted)">
            <span>{{ formatTimestamp(result.at) }}</span>
            <span class="font-mono tabular-nums">{{ result.status || "No response" }} · {{ result.responseTimeMs }} ms</span>
          </p>
          <p v-if="result.error" class="break-words text-(--ui-error)">{{ result.error }}</p>
          <ConditionList :conditions="result.conditions" />
        </div>
      </template>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import { Handle, Position } from "@vue-flow/core";
import SpanLogo from "./SpanLogo.vue";
import { formatDuration } from "~/utils/telemetry/results";
import type { DiagramNode } from "~/utils/telemetry/trace-diagram";

defineProps<{ node: DiagramNode; selected: boolean }>();
</script>

<template>
  <UTooltip :content="{ side: 'right', sideOffset: 10 }" :delay-duration="150" :ui="{ content: 'h-auto p-0 rounded-lg' }">
    <div
      class="relative flex h-16 w-72 cursor-default items-center gap-3 rounded-lg border bg-(--ui-bg-elevated) px-3 transition-colors hover:border-(--ui-border-accented)"
      :class="selected ? 'border-(--ui-primary)' : 'border-(--ui-border)'"
    >
      <Handle type="target" :position="Position.Top" class="opacity-0!" />
      <SpanLogo :logo="node.span.identity.logo" size="lg" />
      <div class="min-w-0 flex-1">
        <p class="flex min-w-0 items-baseline gap-1.5 text-sm">
          <span v-if="node.span.identity.prefix" class="shrink-0 text-(--ui-text-muted)">{{ node.span.identity.prefix }}</span>
          <span class="truncate font-medium text-(--ui-text-highlighted)">{{ node.span.identity.name }}</span>
        </p>
        <p class="truncate text-xs text-(--ui-text-muted)">{{ node.span.identity.detail || node.span.service }}</p>
      </div>
      <span v-if="node.errorCount" class="absolute right-2.5 bottom-2.5 size-2 rounded-full bg-(--ui-error)" />
      <Handle type="source" :position="Position.Bottom" class="opacity-0!" />
    </div>
    <template #content>
      <div class="flex w-64 flex-col text-xs">
        <div class="flex min-w-0 items-center gap-2 border-b border-(--ui-border) px-3 py-2">
          <SpanLogo :logo="node.span.identity.logo" />
          <span v-if="node.span.identity.prefix" class="shrink-0 text-(--ui-text-muted)">{{ node.span.identity.prefix }}</span>
          <span class="truncate font-medium text-(--ui-text-highlighted)">{{ node.span.identity.name }}</span>
          <span v-if="node.count > 1" class="ml-auto shrink-0 rounded bg-(--ui-bg-accented) px-1 font-mono tabular-nums text-(--ui-text-muted)">{{ node.count }}x</span>
        </div>
        <div class="flex flex-col gap-1.5 px-3 py-2.5">
          <template v-if="node.count > 1">
            <div class="flex justify-between gap-6"><span class="text-(--ui-text-muted)">Min</span><Quantity class="font-mono" :text="formatDuration(node.minDurationMs)" /></div>
            <div class="flex justify-between gap-6"><span class="text-(--ui-text-muted)">Avg</span><Quantity class="font-mono" :text="formatDuration(node.avgDurationMs)" /></div>
            <div class="flex justify-between gap-6"><span class="text-(--ui-text-muted)">Max</span><Quantity class="font-mono" :text="formatDuration(node.maxDurationMs)" /></div>
          </template>
          <div v-else class="flex justify-between gap-6"><span class="text-(--ui-text-muted)">Duration</span><Quantity class="font-mono" :text="formatDuration(node.span.durationMs)" /></div>
        </div>
        <div v-if="node.error" class="flex min-w-0 items-center gap-2 border-t border-(--ui-border) px-3 py-2">
          <span class="size-2 shrink-0 rounded-full bg-(--ui-error)" />
          <span class="truncate" :title="node.error">{{ node.error }}</span>
          <span v-if="node.errorCount > 1" class="ml-auto shrink-0 font-mono tabular-nums text-(--ui-text-muted)">{{ node.errorCount }} of {{ node.count }}</span>
        </div>
      </div>
    </template>
  </UTooltip>
</template>

<script setup lang="ts">
import type { EndpointCondition } from "~/utils/alerts-types";

// How each condition of one check went, with what a failed one saw.
defineProps<{ conditions: EndpointCondition[] }>();
</script>

<template>
  <ul class="flex min-w-0 flex-col gap-1 font-mono text-xs">
    <li v-for="condition in conditions" :key="condition.condition" class="flex min-w-0 items-start gap-1.5">
      <UIcon :name="condition.ok ? 'i-lucide-check' : 'i-lucide-x'" class="mt-0.5 size-3 shrink-0" :class="condition.ok ? 'text-(--ui-success)' : 'text-(--ui-error)'" />
      <span class="min-w-0 break-words text-(--ui-text)">
        {{ condition.condition }}<span v-if="!condition.ok && condition.actual !== null" class="text-(--ui-text-muted)"> (was {{ condition.actual }})</span>
      </span>
    </li>
  </ul>
</template>

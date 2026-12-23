<script setup lang="ts">
import type { StatusMeta } from "~/utils/status-text";
import { LoaderCircleIcon } from "~/utils/icons";

// A state as a word: coloured text with a small mark, and a tooltip saying what the state means. Never a tinted pill.
const props = withDefaults(defineProps<{ meta: StatusMeta; size?: "xs" | "sm" }>(), { size: "xs" });
</script>

<template>
  <span class="inline-flex min-w-0">
    <UTooltip :text="meta.hint" :disabled="!meta.hint" :ui="{ content: 'h-auto max-w-72 py-1.5', text: 'whitespace-normal' }">
      <span class="inline-flex items-center gap-1.5 whitespace-nowrap" :class="[meta.class, props.size === 'sm' ? 'text-sm' : 'text-xs']">
        <UIcon :name="meta.icon" class="size-[1.15em] shrink-0" :class="{ 'animate-spin': meta.icon === LoaderCircleIcon }" />
        <span>{{ meta.label }}</span>
      </span>
    </UTooltip>
  </span>
</template>

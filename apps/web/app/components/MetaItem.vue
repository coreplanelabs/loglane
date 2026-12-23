<script setup lang="ts">
// One item of a metadata line (when, how many, how long, where): a small dimmed Lucide icon before the value.
// Lines of these sit in a `flex flex-wrap gap-x-3` row instead of being joined with " · ".
defineProps<{ icon: string; mono?: boolean }>();
</script>

<template>
  <span class="inline-flex min-w-0 items-center gap-1 whitespace-nowrap" :class="mono ? 'font-mono tabular-nums' : ''">
    <UIcon :name="icon" class="size-3.5 shrink-0 text-(--ui-text-dimmed)" />
    <slot />
  </span>
</template>

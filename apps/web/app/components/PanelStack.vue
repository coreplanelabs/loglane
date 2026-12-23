<script setup lang="ts">
// Full-width sections one under another, split by hairlines, for a detail page. `top` adds a hairline above the
// first section (when the header above it is not `bordered`); the last section keeps a line under it so the
// page's content ends on an edge rather than floating.
withDefaults(defineProps<{ top?: boolean }>(), { top: false });
</script>

<template>
  <div class="flex min-w-0 flex-col divide-y divide-(--ui-border) border-b border-(--ui-border)" :class="top && 'border-t'">
    <slot />
  </div>
</template>

<script setup lang="ts">
// Inside a group/handle. Nuxt UI marks a sidebar drag on the sidebar root (data-dragging), just before the handle.
defineProps<{ side: "left" | "right" }>();
</script>

<template>
  <div
    aria-hidden="true"
    :class="side === 'left' ? 'right-1.5' : 'left-1.5'"
    class="pointer-events-none absolute top-1/2 h-3 w-1 -translate-y-1/2 rounded-full bg-(--pl-line) opacity-0 transition-[height,opacity] duration-150 ease-out motion-reduce:transition-none group-[:is(:hover,:focus-visible,[data-resizing],[data-dragging=true]+*)]/handle:h-8 group-[:is(:hover,:focus-visible,[data-resizing],[data-dragging=true]+*)]/handle:opacity-100 group-[:is(:hover,:focus-visible,[data-resizing],[data-dragging=true]+*)]/handle:duration-500 group-[:is(:hover,:focus-visible,[data-resizing],[data-dragging=true]+*)]/handle:ease-spring"
  />
</template>

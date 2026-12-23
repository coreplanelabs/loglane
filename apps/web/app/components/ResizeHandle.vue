<script setup lang="ts">
import ResizeHandleBar from "~/components/ResizeHandleBar.vue";
import type { useResizablePanel } from "~/composables/useResizablePanel";

// The drag handle on the left edge of a panel from useResizablePanel.
defineProps<{ resizer: ReturnType<typeof useResizablePanel>; label: string }>();
</script>

<template>
  <div
    role="separator"
    tabindex="0"
    :aria-label="label"
    aria-orientation="vertical"
    :aria-valuemin="resizer.minWidth"
    :aria-valuemax="resizer.maxWidth.value"
    :aria-valuenow="resizer.width.value"
    :data-resizing="resizer.resizing.value || undefined"
    class="group/handle absolute inset-y-0 -left-2.5 z-10 w-4 cursor-ew-resize touch-none select-none outline-none"
    @pointerdown.prevent="resizer.startResize"
    @pointermove="resizer.resize"
    @pointerup="resizer.endResize"
    @pointercancel="resizer.endResize"
    @lostpointercapture="resizer.endResize"
    @keydown="resizer.resizeWithKeyboard"
  >
    <ResizeHandleBar side="right" />
  </div>
</template>

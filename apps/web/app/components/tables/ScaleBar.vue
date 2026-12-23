<script setup lang="ts">
// A number over a short bar filled to its share of the largest value in its column, so high and low read at a
// glance. The bar's colour follows the share: green in the lower half, amber up to four fifths, red above.
// With nothing to compare against (one value, or all equal) it stays green. `title` says what it is measured against.
const props = defineProps<{ value: number | null | undefined; max: number; min?: number; title?: string }>();
const share = computed(() => {
  if (props.value == null || !Number.isFinite(props.value) || props.max <= 0) return null;
  return Math.min(1, Math.max(0, props.value / props.max));
});
const width = computed(() => (share.value === null ? 0 : Math.max(4, share.value * 100)));
const tone = computed(() => {
  if (share.value === null) return "";
  if (props.min !== undefined && props.min >= props.max) return "bg-(--ui-success)";
  return share.value > 0.8 ? "bg-(--ui-error)" : share.value > 0.5 ? "bg-(--ui-warning)" : "bg-(--ui-success)";
});
</script>

<template>
  <span class="inline-flex w-20 flex-col items-end gap-1" :title="title">
    <slot />
    <span class="h-1 w-full overflow-hidden rounded-full bg-(--ui-bg-accented)" aria-hidden="true">
      <span class="block h-full rounded-full" :class="tone" :style="{ width: `${width}%` }" />
    </span>
  </span>
</template>

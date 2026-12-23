<script setup lang="ts">
// A small line of the values, scaled to its own maximum, for a table cell.
// A line that never leaves zero is drawn muted, so an error-rate sparkline is not red for a healthy service.
// `fluid` stretches the line to its container's width (a card), keeping the stroke its width.
const props = withDefaults(defineProps<{ values: number[]; color?: string; width?: number; height?: number; label?: string; fluid?: boolean }>(), {
  color: "var(--ui-data)",
  width: 96,
  height: 24,
  label: "",
  fluid: false,
});

const points = computed(() => {
  const values = props.values;
  if (values.length === 0) return "";
  const max = Math.max(...values, 0);
  const step = values.length > 1 ? props.width / (values.length - 1) : 0;
  return values
    .map((value, i) => {
      const y = max > 0 ? props.height - 1 - (value / max) * (props.height - 2) : props.height - 1;
      return `${(i * step).toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
});
const stroke = computed(() => (props.values.some((value) => value > 0) ? props.color : "var(--ui-border-accented)"));
</script>

<template>
  <svg
    :width="fluid ? undefined : width"
    :height="height"
    :viewBox="`0 0 ${width} ${height}`"
    :preserveAspectRatio="fluid ? 'none' : undefined"
    role="img"
    :aria-label="label"
    class="overflow-visible"
    :class="fluid ? 'block w-full' : 'shrink-0'"
  >
    <polyline v-if="points" :points="points" fill="none" :stroke="stroke" stroke-width="1.25" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
  </svg>
</template>

<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
// A number with a bar under it sized against the largest value in its column.
const props = defineProps<{ text: string; value: number | undefined; max: number }>();
const width = computed(() => (props.value === undefined || props.max <= 0 ? 0 : Math.max(2, (props.value / props.max) * 100)));
</script>

<template>
  <div class="flex w-28 flex-col gap-1.5">
    <Quantity class="font-mono text-sm text-(--ui-text)" :text="text" />
    <span class="h-0.5 w-full overflow-hidden rounded-full bg-(--ui-bg-accented)">
      <span class="block h-full rounded-full bg-(--ui-data)" :style="{ width: `${width}%` }" />
    </span>
  </div>
</template>

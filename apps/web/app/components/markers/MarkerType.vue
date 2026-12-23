<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import { markerColor, markerIcon, markerTypeLabel } from "~/utils/markers-types";

// A marker's type as its icon and a word, in the colour the charts draw it with.
defineProps<{ type: string | null }>();
</script>

<template>
  <span class="inline-flex items-center gap-1.5 text-xs text-(--ui-text-muted)">
    <Icon :icon="markerIcon(type)" class="size-3.5 shrink-0" :style="{ color: markerColor(type) }" />
    {{ markerTypeLabel(type) }}
  </span>
</template>

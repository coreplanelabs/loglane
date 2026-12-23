<script setup lang="ts">
import { highlightSegments } from "~/utils/record-list";

// A row's text with the list's search marked in it.
const props = defineProps<{ text: string; query?: string }>();
const segments = computed(() => highlightSegments(props.text, props.query ?? ""));
</script>

<template>
  <span>
    <template v-for="(segment, index) in segments" :key="index">
      <mark v-if="segment.match" class="rounded-xs bg-(--ui-primary)/20 text-inherit">{{ segment.text }}</mark>
      <template v-else>{{ segment.text }}</template>
    </template>
  </span>
</template>

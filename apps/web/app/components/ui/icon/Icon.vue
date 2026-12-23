<script setup lang="ts">
import type { HTMLAttributes } from "vue";

// A Lucide icon by its @nuxt/icon name (`i-lucide-*`). UIcon renders a 1em `.iconify` span, which the
// buttons, badges and menus size through their `[&_.iconify]` selectors.
const props = defineProps<{ icon: string; class?: HTMLAttributes["class"] }>();
</script>

<template>
  <UIcon :name="props.icon" data-slot="icon" :class="props.class" />
</template>

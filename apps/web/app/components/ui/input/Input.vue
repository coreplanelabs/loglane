<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { cn } from "../utils";
import { type InputVariants, inputVariants } from ".";

const props = defineProps<{
  variant?: InputVariants["variant"];
  size?: InputVariants["size"];
  class?: HTMLAttributes["class"];
}>();
const model = defineModel<string | number>();
</script>

<template>
  <input v-model="model" data-slot="input" :class="cn(inputVariants({ variant, size }), props.class)" />
</template>

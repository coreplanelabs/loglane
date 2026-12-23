<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { DropdownMenuLabel } from "reka-ui";
import { cn } from "../utils";

const props = defineProps<{ class?: HTMLAttributes["class"]; inset?: boolean }>();
</script>

<template>
  <DropdownMenuLabel
    data-slot="dropdown-menu-label"
    :data-inset="inset ? '' : undefined"
    :class="cn('flex w-full items-center gap-1.5 p-1.5 text-[13px] font-semibold text-highlighted data-inset:ps-8', props.class)"
  >
    <slot />
  </DropdownMenuLabel>
</template>

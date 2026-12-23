<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { DropdownMenuSeparator } from "reka-ui";
import { cn } from "../utils";

const props = defineProps<{ class?: HTMLAttributes["class"] }>();
</script>

<template>
  <DropdownMenuSeparator data-slot="dropdown-menu-separator" :class="cn('-mx-[3px] my-1 h-px shrink-0 bg-(--pl-line)', props.class)" />
</template>

<script setup lang="ts">
import type { PrimitiveProps } from "reka-ui";
import { DropdownMenuTrigger, useForwardProps } from "reka-ui";

const props = defineProps<{ asChild?: boolean; as?: PrimitiveProps["as"]; disabled?: boolean }>();

const forwarded = useForwardProps(props);
</script>

<template>
  <DropdownMenuTrigger data-slot="dropdown-menu-trigger" v-bind="forwarded">
    <slot />
  </DropdownMenuTrigger>
</template>

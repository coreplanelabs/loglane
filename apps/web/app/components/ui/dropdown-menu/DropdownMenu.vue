<script setup lang="ts">
import { DropdownMenuRoot, useForwardPropsEmits } from "reka-ui";

const props = withDefaults(defineProps<{ open?: boolean; defaultOpen?: boolean; modal?: boolean; dir?: "ltr" | "rtl" }>(), {
  open: undefined,
  defaultOpen: undefined,
  modal: true,
  dir: undefined,
});
const emits = defineEmits<{ "update:open": [open: boolean] }>();

const forwarded = useForwardPropsEmits(props, emits);
</script>

<template>
  <DropdownMenuRoot v-slot="slotProps" data-slot="dropdown-menu" v-bind="forwarded">
    <slot v-bind="slotProps" />
  </DropdownMenuRoot>
</template>

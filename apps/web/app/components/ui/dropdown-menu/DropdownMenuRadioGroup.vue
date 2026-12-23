<script setup lang="ts">
import type { AcceptableValue } from "reka-ui";
import { DropdownMenuRadioGroup, useForwardPropsEmits } from "reka-ui";

const props = withDefaults(defineProps<{ modelValue?: string }>(), { modelValue: undefined });
const emits = defineEmits<{ "update:modelValue": [value: AcceptableValue] }>();

const forwarded = useForwardPropsEmits(props, emits);
</script>

<template>
  <DropdownMenuRadioGroup data-slot="dropdown-menu-radio-group" v-bind="forwarded">
    <slot />
  </DropdownMenuRadioGroup>
</template>

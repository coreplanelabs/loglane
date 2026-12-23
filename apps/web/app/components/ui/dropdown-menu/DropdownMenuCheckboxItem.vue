<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { DropdownMenuCheckboxItem, DropdownMenuItemIndicator, useForwardPropsEmits } from "reka-ui";
import { computed } from "vue";
import { cn } from "../utils";
import { menuItemClass } from ".";
import { CheckIcon } from "~/utils/icons";
import { Icon } from "../icon";

const props = withDefaults(
  defineProps<{
    modelValue?: boolean | "indeterminate";
    disabled?: boolean;
    textValue?: string;
    class?: HTMLAttributes["class"];
  }>(),
  { modelValue: undefined },
);
const emits = defineEmits<{ select: [event: Event]; "update:modelValue": [value: boolean] }>();

const delegated = computed(() => {
  const { class: _class, ...rest } = props;
  return rest;
});
const forwarded = useForwardPropsEmits(delegated, emits);
</script>

<template>
  <!-- The tick sits at the end of the row, where UDropdownMenu drew it. -->
  <DropdownMenuCheckboxItem data-slot="dropdown-menu-checkbox-item" v-bind="forwarded" :class="cn(menuItemClass, props.class)">
    <slot />
    <DropdownMenuItemIndicator class="ms-auto flex items-center">
      <slot name="indicator-icon">
        <Icon :icon="CheckIcon" class="text-current" />
      </slot>
    </DropdownMenuItemIndicator>
  </DropdownMenuCheckboxItem>
</template>

<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { DropdownMenuItemIndicator, DropdownMenuRadioItem, useForwardPropsEmits } from "reka-ui";
import { computed } from "vue";
import { cn } from "../utils";
import { menuItemClass } from ".";
import { CheckIcon } from "~/utils/icons";
import { Icon } from "../icon";

const props = defineProps<{ value: string; disabled?: boolean; textValue?: string; class?: HTMLAttributes["class"] }>();
const emits = defineEmits<{ select: [event: Event] }>();

const delegated = computed(() => {
  const { class: _class, ...rest } = props;
  return rest;
});
const forwarded = useForwardPropsEmits(delegated, emits);
</script>

<template>
  <DropdownMenuRadioItem data-slot="dropdown-menu-radio-item" v-bind="forwarded" :class="cn(menuItemClass, props.class)">
    <slot />
    <DropdownMenuItemIndicator class="ms-auto flex items-center">
      <slot name="indicator-icon">
        <Icon :icon="CheckIcon" class="text-current" />
      </slot>
    </DropdownMenuItemIndicator>
  </DropdownMenuRadioItem>
</template>

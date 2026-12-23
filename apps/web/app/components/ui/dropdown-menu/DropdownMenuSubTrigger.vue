<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { DropdownMenuSubTrigger, useForwardProps } from "reka-ui";
import { computed } from "vue";
import { cn } from "../utils";
import { menuItemClass } from ".";
import { ChevronRightIcon } from "~/utils/icons";
import { Icon } from "../icon";

const props = defineProps<{ disabled?: boolean; textValue?: string; class?: HTMLAttributes["class"]; inset?: boolean }>();

const delegated = computed(() => {
  const { class: _class, inset: _inset, ...rest } = props;
  return rest;
});
const forwarded = useForwardProps(delegated);
</script>

<template>
  <DropdownMenuSubTrigger
    data-slot="dropdown-menu-sub-trigger"
    :data-inset="inset ? '' : undefined"
    v-bind="forwarded"
    :class="cn(menuItemClass, 'data-inset:ps-8', props.class)"
  >
    <slot />
    <Icon :icon="ChevronRightIcon" class="ms-auto text-current" />
  </DropdownMenuSubTrigger>
</template>

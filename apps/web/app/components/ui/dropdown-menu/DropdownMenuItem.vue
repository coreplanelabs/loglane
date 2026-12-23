<script setup lang="ts">
import type { PrimitiveProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import { DropdownMenuItem, useForwardPropsEmits } from "reka-ui";
import { computed } from "vue";
import { cn } from "../utils";
import { menuItemClass } from ".";

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    textValue?: string;
    asChild?: boolean;
    as?: PrimitiveProps["as"];
    class?: HTMLAttributes["class"];
    inset?: boolean;
    variant?: "default" | "destructive";
  }>(),
  { variant: "default" },
);
const emits = defineEmits<{ select: [event: Event] }>();

const delegated = computed(() => {
  const { class: _class, inset: _inset, variant: _variant, ...rest } = props;
  return rest;
});
const forwarded = useForwardPropsEmits(delegated, emits);
</script>

<template>
  <DropdownMenuItem
    data-slot="dropdown-menu-item"
    :data-inset="inset ? '' : undefined"
    :data-variant="variant"
    v-bind="forwarded"
    :class="cn(menuItemClass, 'data-inset:ps-8 data-[variant=destructive]:text-destructive data-[variant=destructive]:data-highlighted:before:bg-destructive/10', props.class)"
  >
    <slot />
  </DropdownMenuItem>
</template>

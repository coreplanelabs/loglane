<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { DropdownMenuContent, DropdownMenuPortal, useForwardPropsEmits } from "reka-ui";
import { computed } from "vue";
import { cn } from "../utils";
import { menuContentClass, menuViewportClass } from ".";

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    side?: "top" | "right" | "bottom" | "left";
    sideOffset?: number;
    align?: "start" | "center" | "end";
    alignOffset?: number;
    avoidCollisions?: boolean;
    collisionPadding?: number;
    loop?: boolean;
    class?: HTMLAttributes["class"];
  }>(),
  { side: "bottom", sideOffset: 8, collisionPadding: 8, avoidCollisions: undefined, loop: undefined },
);
const emits = defineEmits<{
  escapeKeyDown: [event: KeyboardEvent];
  pointerDownOutside: [event: CustomEvent];
  focusOutside: [event: CustomEvent];
  interactOutside: [event: CustomEvent];
  closeAutoFocus: [event: Event];
}>();

const delegated = computed(() => {
  const { class: _class, ...rest } = props;
  return rest;
});
const forwarded = useForwardPropsEmits(delegated, emits);
</script>

<template>
  <DropdownMenuPortal>
    <DropdownMenuContent data-slot="dropdown-menu-content" v-bind="{ ...$attrs, ...forwarded }" :class="cn(menuContentClass, props.class)">
      <div data-slot="dropdown-menu-viewport" :class="menuViewportClass">
        <slot />
      </div>
    </DropdownMenuContent>
  </DropdownMenuPortal>
</template>

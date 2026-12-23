<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { DropdownMenuPortal, DropdownMenuSubContent, useForwardPropsEmits } from "reka-ui";
import { computed } from "vue";
import { cn } from "../utils";
import { menuContentClass, menuViewportClass } from ".";

defineOptions({ inheritAttrs: false });

// Portalled like the root menu, so a scrolling or animating parent never clips it.
const props = withDefaults(
  defineProps<{
    sideOffset?: number;
    alignOffset?: number;
    avoidCollisions?: boolean;
    collisionPadding?: number;
    loop?: boolean;
    class?: HTMLAttributes["class"];
  }>(),
  { sideOffset: 3, alignOffset: -4, collisionPadding: 8, avoidCollisions: undefined, loop: undefined },
);
const emits = defineEmits<{
  escapeKeyDown: [event: KeyboardEvent];
  pointerDownOutside: [event: CustomEvent];
  focusOutside: [event: CustomEvent];
  interactOutside: [event: CustomEvent];
}>();

const delegated = computed(() => {
  const { class: _class, ...rest } = props;
  return rest;
});
const forwarded = useForwardPropsEmits(delegated, emits);
</script>

<template>
  <DropdownMenuPortal>
    <DropdownMenuSubContent data-slot="dropdown-menu-sub-content" v-bind="{ ...$attrs, ...forwarded }" :class="cn(menuContentClass, props.class)">
      <div data-slot="dropdown-menu-viewport" :class="menuViewportClass">
        <slot />
      </div>
    </DropdownMenuSubContent>
  </DropdownMenuPortal>
</template>

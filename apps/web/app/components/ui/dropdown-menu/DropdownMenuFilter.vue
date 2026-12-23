<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { DropdownMenuFilter, useForwardPropsEmits } from "reka-ui";
import { computed } from "vue";
import { cn } from "../utils";

// The search box at the top of a menu, kept in view while the items under it scroll. It highlights and
// moves through the items; which items a term lists is the caller's to decide.
const props = withDefaults(defineProps<{ modelValue?: string; autoFocus?: boolean; disabled?: boolean; placeholder?: string; class?: HTMLAttributes["class"] }>(), {
  modelValue: undefined,
  autoFocus: true,
});
const emits = defineEmits<{ "update:modelValue": [value: string] }>();

const delegated = computed(() => {
  const { class: _class, placeholder: _placeholder, ...rest } = props;
  return rest;
});
const forwarded = useForwardPropsEmits(delegated, emits);
</script>

<template>
  <DropdownMenuFilter
    data-slot="dropdown-menu-filter"
    v-bind="forwarded"
    :placeholder="placeholder"
    autocomplete="off"
    :class="
      cn(
        'sticky -top-[3px] z-10 -mx-[3px] -mt-[3px] mb-1 block w-[calc(100%+6px)] shrink-0 bg-popover px-[9px] py-1.5 text-[13px]/5 text-highlighted shadow-[inset_0_-1px_0_var(--pl-line)] placeholder:text-dimmed focus:outline-none',
        props.class,
      )
    "
    @change.stop
  />
</template>

<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { computed } from "vue";
import { TabsRoot, useForwardPropsEmits } from "reka-ui";
import { cn } from "../utils";

// Reka's TabsRoot props are spelled out instead of extended: the SFC compiler cannot resolve an extended type from
// another package without TypeScript registered, which the Bun test preload lacks.
interface Props {
  modelValue?: string | number;
  defaultValue?: string | number;
  orientation?: "horizontal" | "vertical";
  activationMode?: "automatic" | "manual";
  unmountOnHide?: boolean;
  class?: HTMLAttributes["class"];
}

const props = withDefaults(defineProps<Props>(), { unmountOnHide: true });
const emits = defineEmits<{ "update:modelValue": [value: string | number] }>();

const delegatedProps = computed(() => {
  const { class: _class, ...rest } = props;
  return rest;
});
const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
  <TabsRoot v-slot="slotProps" data-slot="tabs" v-bind="forwarded" :class="cn('flex flex-col gap-2', props.class)">
    <slot v-bind="slotProps" />
  </TabsRoot>
</template>

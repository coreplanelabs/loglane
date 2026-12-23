<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { TabsContent } from "reka-ui";
import { cn } from "../utils";

interface Props {
  value: string | number;
  forceMount?: boolean;
  class?: HTMLAttributes["class"];
}

const props = defineProps<Props>();
</script>

<template>
  <TabsContent data-slot="tabs-content" :value="value" :force-mount="forceMount" :class="cn('flex-1 outline-none', props.class)">
    <slot />
  </TabsContent>
</template>

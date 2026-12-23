<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { inject } from "vue";
import { TabsTrigger } from "reka-ui";
import { cn } from "../utils";
import { tabsListContextKey, tabsTriggerVariants } from ".";

interface Props {
  value: string | number;
  disabled?: boolean;
  class?: HTMLAttributes["class"];
}

const props = defineProps<Props>();

// The list says how its triggers look, so a trigger never sets a variant or a size of its own.
const list = inject(tabsListContextKey, null);
</script>

<template>
  <TabsTrigger
    data-slot="tabs-trigger"
    :value="value"
    :disabled="disabled"
    :class="cn(tabsTriggerVariants({ variant: list?.variant, size: list?.size }), props.class)"
  >
    <!-- The tab's content as one box: a line variant draws its line as wide as this. -->
    <span data-slot="tabs-trigger-content" class="inline-flex items-center gap-1.5">
      <slot />
    </span>
  </TabsTrigger>
</template>

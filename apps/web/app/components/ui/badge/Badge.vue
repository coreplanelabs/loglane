<script setup lang="ts">
import type { PrimitiveProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import type { BadgeVariants } from ".";
import { Primitive } from "reka-ui";
import { cn } from "../utils";
import { badgeVariants } from ".";

// as and asChild are spelled out instead of extending PrimitiveProps: the SFC compiler cannot resolve
// an extended type from another package without TypeScript registered, which the Bun test preload lacks.
interface Props {
  variant?: BadgeVariants["variant"];
  size?: BadgeVariants["size"];
  class?: HTMLAttributes["class"];
  as?: PrimitiveProps["as"];
  asChild?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  as: "span",
});
</script>

<template>
  <Primitive
    data-slot="badge"
    :data-variant="variant"
    :data-size="size"
    :as="as"
    :as-child="asChild"
    :class="cn(badgeVariants({ variant, size }), props.class)"
  >
    <slot />
  </Primitive>
</template>

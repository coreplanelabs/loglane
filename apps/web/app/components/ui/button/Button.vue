<script setup lang="ts">
import type { PrimitiveProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import type { ButtonVariants } from ".";
import { Primitive } from "reka-ui";
import { cn } from "../utils";
import { buttonVariants } from ".";
import { LoaderCircleIcon } from "~/utils/icons";
import { Icon } from "../icon";

// as and asChild are spelled out instead of extending PrimitiveProps: the SFC compiler cannot resolve
// an extended type from another package without TypeScript registered, which the Bun test preload lacks.
interface Props {
  variant?: ButtonVariants["variant"];
  size?: ButtonVariants["size"];
  class?: HTMLAttributes["class"];
  as?: PrimitiveProps["as"];
  asChild?: boolean;
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  loading?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  as: "button",
});
</script>

<template>
  <!-- A native button defaults to submit, which would submit any form around it; UButton defaulted to button too. -->
  <Primitive
    data-slot="button"
    :data-variant="variant"
    :data-size="size"
    :as="as"
    :as-child="asChild"
    :type="type ?? (asChild || as !== 'button' ? undefined : 'button')"
    :disabled="disabled || loading || undefined"
    :aria-busy="loading || undefined"
    :class="cn(buttonVariants({ variant, size }), props.class)"
  >
    <!-- as-child renders exactly one element, so a link carries no spinner. -->
    <Icon v-if="loading && !asChild" data-slot="spinner" class="animate-spin" :icon="LoaderCircleIcon" />
    <slot />
  </Primitive>
</template>

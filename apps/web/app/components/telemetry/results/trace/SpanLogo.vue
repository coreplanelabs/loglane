<script setup lang="ts">
import { isLogoName, Logo } from "@loglane/logos";
import { CpuIcon } from "~/utils/icons";
import type { SpanMark } from "~/utils/telemetry/span-identity";

const SIZES = { xs: "size-3.5", sm: "size-4", md: "size-6", lg: "size-8" } as const;

// The logo of what a span called, from @loglane/logos. A feature with no logo of its own names a Lucide icon instead;
// a span whose logo the package lacks gets a chip icon.
const props = withDefaults(defineProps<{ logo: SpanMark; size?: keyof typeof SIZES }>(), { size: "sm" });
const known = computed(() => isLogoName(props.logo));
const icon = computed(() => (props.logo.startsWith("i-lucide-") ? props.logo : CpuIcon));
</script>

<template>
  <Logo v-if="known" :name="logo" class="shrink-0" :class="SIZES[size]" />
  <UIcon v-else :name="icon" class="shrink-0 text-(--ui-text-muted)" :class="SIZES[size]" />
</template>

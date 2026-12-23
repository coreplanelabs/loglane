<script setup lang="ts">
import { TYPE_LETTERS } from "~/utils/telemetry/labels";
import type { ValueType } from "~/utils/telemetry/query";

defineProps<{ type: ValueType; inherit?: boolean }>();

const TONE: Record<ValueType, string> = {
  string: "text-primary",
  number: "text-(--ui-info)",
  boolean: "text-(--ui-secondary)",
};
</script>

<template>
  <span
    class="inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] text-[10px] font-medium leading-none ring-1 ring-current/50 ring-inset"
    :class="inherit ? 'text-current' : TONE[type]"
    :title="type"
  >{{ TYPE_LETTERS[type] }}</span>
</template>

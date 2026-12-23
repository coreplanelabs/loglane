<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { XIcon } from "~/utils/icons";

// Under the last row: how many rows the chips leave out, with the way back.
defineProps<{ count: number; one: string; many: string }>();
defineEmits<{ clear: [] }>();
</script>

<template>
  <div class="flex items-center justify-center gap-1 py-3 text-xs text-(--ui-text-muted)">
    <span><span class="font-mono font-medium tabular-nums text-(--ui-text)">{{ count }}</span> <span class="font-medium text-(--ui-text)">{{ count === 1 ? one : many }}</span> hidden by filters</span>
    <Button variant="ghost" size="xs" class="text-(--ui-text)" @click="$emit('clear')">Clear filters<Icon :icon="XIcon" /></Button>
  </div>
</template>

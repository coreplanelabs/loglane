<script setup lang="ts">
import { Icon } from "~/components/ui/icon";

// One fact of a marker: a small label (with a dimmed icon) over its value. The facts sit in a plain grid
// with no hairlines between them, so a short list leaves no empty boxes. `gutter` is no longer used here.
defineProps<{ label: string; icon?: string; gutter?: string; wide?: boolean }>();
</script>

<template>
  <div class="flex min-w-0 flex-col gap-1" :class="wide ? 'col-span-2' : ''">
    <dt class="flex items-center gap-1 text-xs text-(--ui-text-muted)">
      <Icon v-if="icon" :icon="icon" class="size-3.5 shrink-0 text-(--ui-text-dimmed)" />{{ label }}
    </dt>
    <dd class="min-w-0 truncate text-sm text-(--ui-text-highlighted)"><slot /></dd>
  </div>
</template>

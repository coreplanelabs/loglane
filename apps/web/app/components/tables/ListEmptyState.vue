<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import type { ListEmpty } from "~/composables/useListEmpty";
import { XIcon } from "~/utils/icons";

// Stands in for the table when the list shows no rows. `none` is the list's first run, with its icon and
// the action that fills it in the default slot; the others say why nothing shows and offer the way back.
const props = defineProps<{ empty: ListEmpty; count?: number; one: string; many: string; icon?: string; query?: string }>();
defineEmits<{ clear: []; clearSearch: [] }>();
</script>

<template>
  <div class="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-4 py-16 text-center">
    <template v-if="props.empty.kind === 'none' || props.empty.kind === 'tab'">
      <Icon v-if="icon" :icon="icon" class="size-8 text-(--ui-text-dimmed)" />
      <div class="space-y-1">
        <p class="text-sm font-medium text-(--ui-text-highlighted)">{{ props.empty.title }}</p>
        <p class="max-w-sm text-sm text-pretty text-(--ui-text-muted)">{{ props.empty.description }}</p>
      </div>
      <div v-if="$slots.default" class="flex flex-wrap items-center justify-center gap-2 pt-2"><slot /></div>
    </template>
    <template v-else-if="props.empty.kind === 'search'">
      <p class="text-sm font-medium text-(--ui-text-highlighted)">No {{ many }} match “{{ query }}”</p>
      <Button variant="secondary" size="sm" @click="$emit('clearSearch')">Clear search<Icon :icon="XIcon" /></Button>
    </template>
    <template v-else>
      <p class="text-sm font-medium text-(--ui-text-highlighted)">No {{ many }} match these filters</p>
      <div v-if="count" class="flex items-center gap-6 rounded-lg p-1 text-xs text-(--ui-text-muted) shadow-hairline">
        <span class="pl-2">
          <span class="font-mono font-medium tabular-nums text-(--ui-text)">{{ count }}</span> <span class="font-medium text-(--ui-text)">{{ count === 1 ? one : many }}</span> hidden by filters
        </span>
        <Button variant="ghost" size="sm" class="text-(--ui-text)" @click="$emit('clear')">Clear filters<Icon :icon="XIcon" /></Button>
      </div>
      <Button v-else variant="secondary" size="sm" @click="$emit('clear')">Clear filters<Icon :icon="XIcon" /></Button>
    </template>
  </div>
</template>

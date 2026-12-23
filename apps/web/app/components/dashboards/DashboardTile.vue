<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import HighlightedText from "~/components/tables/HighlightedText.vue";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { IconGlyph } from "~/components/ui/icon";
import type { Dashboard } from "~/utils/api-types";
import DashboardSketch from "./DashboardSketch.vue";
import { ROW_ACTIONS_ICON } from "~/utils/table-rows";

// One dashboard as a tile: a sketch of its layout (DashboardSketch), then its name and when it changed.
// A click opens it; the checkbox selects it for bulk actions.
defineProps<{
  dashboard: Dashboard;
  to: string;
  query: string;
  selected: boolean;
  selecting: boolean;
  items: DropdownMenuItem[][];
}>();
const emit = defineEmits<{ open: [event: MouseEvent]; select: [value: boolean] }>();
</script>

<template>
  <div
    class="group relative flex cursor-pointer flex-col overflow-hidden rounded-lg border border-(--ui-border) bg-(--ui-bg) transition-colors hover:border-(--ui-border-accented)"
    :class="selected && 'border-(--ui-primary)/60 hover:border-(--ui-primary)/60'"
    @click="emit('open', $event)"
  >
    <div class="relative h-36 overflow-hidden border-b border-(--ui-border) bg-(--ui-bg-muted) p-3">
      <DashboardSketch :seed="dashboard.id" :widgets="dashboard.widgets" />
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-linear-to-t from-(--ui-bg-muted) to-transparent" />

      <div class="absolute top-2 left-2 transition-opacity" :class="selected || selecting ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'" @click.stop>
        <UCheckbox :model-value="selected" :aria-label="`Select ${dashboard.name}`" @update:model-value="(value: boolean | 'indeterminate') => emit('select', value === true)" />
      </div>
    </div>

    <div class="flex items-start gap-2 px-3 py-2.5">
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <NuxtLink :to="to" class="truncate text-sm font-medium text-(--ui-text-highlighted) focus-visible:underline focus-visible:outline-none" @click.stop>
          <HighlightedText :text="dashboard.name" :query="query" />
        </NuxtLink>
        <span v-if="dashboard.description" class="line-clamp-2 text-xs text-(--ui-text-muted)">
          <HighlightedText :text="dashboard.description" :query="query" />
        </span>
        <span class="text-xs text-(--ui-text-dimmed)">
          {{ dashboard.widgets.length }} {{ dashboard.widgets.length === 1 ? "widget" : "widgets" }} ·
          <Timestamp :date="dashboard.updatedAt" format="relative" action="Changed" />
        </span>
      </div>
      <div class="-mr-1 shrink-0" @click.stop>
        <UDropdownMenu :items="items" :content="{ align: 'end' }">
          <Button variant="ghost" size="icon-sm" :aria-label="`Actions for ${dashboard.name}`" class="text-(--ui-text-muted) data-[state=open]:bg-primary/10 data-[state=open]:text-primary">
            <IconGlyph :icon="ROW_ACTIONS_ICON" />
          </Button>
        </UDropdownMenu>
      </div>
    </div>
  </div>
</template>

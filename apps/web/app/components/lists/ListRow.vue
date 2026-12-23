<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import type { RouteLocationRaw } from "vue-router";
import { Button } from "~/components/ui/button";
import { Icon, IconGlyph } from "~/components/ui/icon";
import { ROW_ACTIONS_BUTTON, ROW_ACTIONS_ICON, wantsNewTab } from "~/utils/table-rows";

// One record of a list page (issues, incidents, services) as a line to scan, not a spreadsheet row: a leading
// icon for its state, a headline, a quiet line of what it is about, and on the right what it measures, drawn
// rather than written. No column headers: the toolbar sorts and filters. The icon turns into a checkbox on
// hover, or for every row once one is selected. A click opens the record; `dimmed` quiets one that is done.
const props = defineProps<{
  to: RouteLocationRaw;
  label: string;
  icon?: string;
  iconClass?: string;
  selected?: boolean;
  selecting?: boolean;
  dimmed?: boolean;
  items?: DropdownMenuItem[][];
}>();
const emit = defineEmits<{ open: [event: MouseEvent]; select: [value: boolean] }>();
const checkboxShown = computed(() => props.selected || props.selecting);
// The headline is a real link (for a new tab, or to copy), but a plain click opens the record the way the row
// does, so a page that opens records in a panel gets the panel from either.
function onTitle(event: MouseEvent) {
  if (wantsNewTab(event)) return;
  event.preventDefault();
  emit("open", event);
}
</script>

<template>
  <div
    class="group relative flex cursor-pointer items-center gap-3 border-b border-(--ui-border) px-3 py-3 transition-colors hover:bg-(--ui-bg-elevated)/40 sm:px-6"
    :class="selected && 'bg-(--ui-bg-elevated)/60 hover:bg-(--ui-bg-elevated)/60'"
    @click="emit('open', $event)"
  >
    <div class="relative grid size-5 shrink-0 place-items-center" @click.stop>
      <Icon
        v-if="icon"
        :icon="icon"
        class="size-4 transition-opacity"
        :class="[iconClass ?? 'text-(--ui-text-muted)', checkboxShown ? 'opacity-0' : 'group-hover:opacity-0 group-focus-within:opacity-0']"
      />
      <div class="absolute inset-0 grid place-items-center transition-opacity" :class="checkboxShown ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'">
        <UCheckbox :model-value="!!selected" :aria-label="`Select ${label}`" @update:model-value="(value: boolean | 'indeterminate') => emit('select', value === true)" />
      </div>
    </div>

    <div class="flex min-w-0 flex-1 flex-col gap-1" :class="dimmed && 'opacity-60'">
      <NuxtLink :to="to" class="flex min-w-0 items-baseline gap-1.5 text-sm focus-visible:underline focus-visible:outline-none" @click.stop="onTitle">
        <slot name="title" />
      </NuxtLink>
      <div v-if="$slots.meta" class="flex min-w-0 items-center gap-x-2 text-xs text-(--ui-text-muted)">
        <slot name="meta" />
      </div>
    </div>

    <div v-if="$slots.aside" class="hidden shrink-0 items-center gap-6 md:flex" :class="dimmed && 'opacity-60'">
      <slot name="aside" />
    </div>

    <div v-if="items?.length" class="shrink-0" @click.stop>
      <UDropdownMenu :items="items" :content="{ align: 'end' }">
        <Button v-bind="ROW_ACTIONS_BUTTON" size="icon-sm" :aria-label="`Actions for ${label}`"><IconGlyph :icon="ROW_ACTIONS_ICON" /></Button>
      </UDropdownMenu>
    </div>
  </div>
</template>

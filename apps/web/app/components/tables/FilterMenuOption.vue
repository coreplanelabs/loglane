<script setup lang="ts">
import { DropdownMenuItem } from "~/components/ui/dropdown-menu";
import { Icon } from "~/components/ui/icon";
import { CheckIcon } from "~/utils/icons";
import type { ListFilterOption } from "~/utils/list-filters";
import FilterOptionMark from "./FilterOptionMark.vue";

// One value in a filter menu, with how many rows picking it would list. A click on its box, or with Shift, Cmd
// or Ctrl held, adds the value and leaves the menu open; the item's select event does not carry the click, so
// the click is read on its way down.
defineProps<{ option: ListFilterOption; checked: boolean; checkable: boolean; count?: number; group?: string }>();
const emit = defineEmits<{ select: [event: Event, adding: boolean] }>();

let adding = false;
function readClick(event: MouseEvent) {
  adding = event.shiftKey || event.metaKey || event.ctrlKey || (event.target instanceof Element && event.target.closest("[data-filter-toggle]") !== null);
}
function onSelect(event: Event) {
  emit("select", event, adding);
  adding = false;
}
</script>

<template>
  <DropdownMenuItem :disabled="option.held || option.disabled" :text-value="option.label" class="data-disabled:cursor-default data-disabled:opacity-40" @click.capture="readClick" @select="onSelect">
    <span
      data-filter-toggle
      class="flex size-3.5 shrink-0 items-center justify-center rounded-[3px] transition-opacity"
      :class="checked || option.held ? 'bg-primary' : checkable ? 'opacity-0 shadow-hairline group-data-highlighted:opacity-100' : 'opacity-0'"
    >
      <Icon v-if="checked || option.held" :icon="CheckIcon" class="size-3 text-inverted" />
    </span>
    <FilterOptionMark :option="option" />
    <span v-if="option.description" class="flex min-w-0 flex-1 flex-col">
      <span class="truncate">{{ option.label }}</span>
      <span class="text-xs text-(--ui-text-dimmed)">{{ option.description }}</span>
    </span>
    <span v-else class="min-w-0 flex-1 truncate"><span v-if="group" class="text-(--ui-text-dimmed)">{{ group }} › </span>{{ option.label }}</span>
    <span v-if="count" class="font-mono text-xs tabular-nums text-(--ui-text-dimmed)">{{ count }}</span>
  </DropdownMenuItem>
</template>

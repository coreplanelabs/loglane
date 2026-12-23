<script setup lang="ts">
import { Icon } from "~/components/ui/icon";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "~/utils/icons";
import { nextSort, type SortColumn, type SortTable } from "~/utils/table-sort";

// A column header that sorts its table: a click sorts by it, highest first, a second click lowest first,
// a third goes back to the table's own order. The arrow shows which way it is sorted; an unsorted header
// shows a faint double arrow on hover, so every header reads as clickable.
// It sets the table's sorting itself rather than through the column, so a list that sorts its own rows
// (manual sorting, no accessor on the column) sorts from its headers too.
const props = withDefaults(defineProps<{ label: string; column: SortColumn; table: SortTable; align?: "left" | "right" }>(), { align: "left" });
const sorted = computed(() => props.column.getIsSorted());
function toggle() {
  const next = nextSort(sorted.value);
  props.table.setSorting(next === null ? [] : [{ id: props.column.id, desc: next === "desc" }]);
}
</script>

<template>
  <button
    type="button"
    class="group/sort -mx-1 inline-flex items-center gap-1 rounded-sm px-1 whitespace-nowrap hover:text-(--ui-text-highlighted)"
    :class="[align === 'right' && 'flex-row-reverse', sorted && 'text-(--ui-text-highlighted)']"
    @click.stop="toggle"
  >
    {{ label }}
    <Icon v-if="sorted" :icon="sorted === 'asc' ? ArrowUpIcon : ArrowDownIcon" class="size-3.5 shrink-0" />
    <Icon v-else :icon="ArrowUpDownIcon" class="size-3.5 shrink-0 opacity-0 transition-opacity group-hover/sort:opacity-50" />
  </button>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import { Icon } from "~/components/ui/icon";
import type { EventFieldActions } from "~/composables/useEventFieldActions";
import { type FieldRow, rowFilter, withCalculation, withFilter, withGroupBy } from "~/utils/telemetry/field-actions";
import { ChartLineIcon, CircleCheckIcon, CircleDashedIcon, CopyIcon, EllipsisIcon, FilterIcon, FilterXIcon, GroupIcon } from "~/utils/icons";

// The menu of one row of an event's JSON in Explorer: filter on its value (or exclude it), on whether the
// field is there, group by it, chart it, or copy it. Each choice changes the query and runs it.
const props = defineProps<{ row: FieldRow; actions: EventFieldActions }>();

const open = ref(false);
const toast = useToast();
const { copy } = useClipboard();

const shown = computed(() => {
  const value = props.row.value;
  if (value === null) return "null";
  const text = typeof value === "string" ? `"${value}"` : String(value);
  return text.length > 32 ? `${text.slice(0, 31)}…` : text;
});

async function copyText(text: string, title: string) {
  await copy(text);
  toast.add({ title });
}

const items = computed<DropdownMenuItem[][]>(() => {
  const { row, actions } = props;
  const valued = row.value !== null;
  const filters: DropdownMenuItem[] = valued
    ? [
        { label: `= ${shown.value}`, icon: FilterIcon, onSelect: () => actions((query) => withFilter(query, rowFilter(row, "eq"))) },
        { label: `!= ${shown.value}`, icon: FilterXIcon, onSelect: () => actions((query) => withFilter(query, rowFilter(row, "neq"))) },
      ]
    : [];
  filters.push(
    { label: "Exists", icon: CircleCheckIcon, onSelect: () => actions((query) => withFilter(query, rowFilter(row, "exists"))) },
    { label: "Does not exist", icon: CircleDashedIcon, onSelect: () => actions((query) => withFilter(query, rowFilter(row, "is_null"))) },
  );
  const charts: DropdownMenuItem[] =
    row.type === "number"
      ? [
          { label: `P90(${row.key})`, icon: ChartLineIcon, onSelect: () => actions((query) => withCalculation(query, row, "p90")) },
          { label: `AVG(${row.key})`, icon: ChartLineIcon, onSelect: () => actions((query) => withCalculation(query, row, "avg")) },
        ]
      : [{ label: `COUNT_DISTINCT(${row.key})`, icon: ChartLineIcon, onSelect: () => actions((query) => withCalculation(query, row, "uniq")) }];
  return [
    [{ type: "label", label: row.key }, ...filters],
    [{ label: "Group by", icon: GroupIcon, onSelect: () => actions((query) => withGroupBy(query, row)) }, ...charts],
    [
      { label: "Copy key", icon: CopyIcon, onSelect: () => void copyText(row.key, "Copied the key") },
      ...(valued ? [{ label: "Copy value", icon: CopyIcon, onSelect: () => void copyText(String(row.value), "Copied the value") }] : []),
    ],
  ];
});
</script>

<template>
  <UDropdownMenu v-model:open="open" :items="items" :content="{ align: 'start', side: 'bottom', sideOffset: 4 }" :ui="{ content: 'min-w-52 max-w-80', itemLabel: 'truncate font-mono text-xs', itemLeadingIcon: 'size-3.5 text-(--ui-text-muted)' }">
    <button
      type="button"
      class="json-row-menu ml-1 inline-flex size-5 items-center align-middle justify-center rounded text-(--ui-text-muted) hover:bg-(--ui-bg-accented) hover:text-(--ui-text)"
      :class="open ? 'opacity-100 bg-(--ui-bg-accented)' : 'opacity-0'"
      :aria-label="`Actions for ${row.key}`"
      @click.stop
    >
      <Icon :icon="EllipsisIcon" class="size-3.5" />
    </button>
  </UDropdownMenu>
</template>

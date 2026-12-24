<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import { Icon } from "~/components/ui/icon";
import type { EventFieldActions } from "~/composables/useEventFieldActions";
import { CopyIcon, EllipsisIcon, FilterIcon, FilterXIcon } from "~/utils/icons";
import { canNarrow, groupFilter, withGroup } from "~/utils/telemetry/field-actions";
import type { ExplorerQuery, Filter } from "~/utils/telemetry/query";
import type { TelemetryGroup } from "~/utils/telemetry/results";

// The menu of one group in the table under Explorer's charts: filter to the group, exclude one of its values,
// or copy it. Filtering changes the query and runs it.
const props = defineProps<{ label: string; groups: TelemetryGroup[]; query: ExplorerQuery; actions: EventFieldActions }>();

const open = ref(false);
const toast = useToast();
const { copy } = useClipboard();

function filterLabel(filter: Filter): string {
  if (filter.operation === "is_null") return `${filter.key} does not exist`;
  if (filter.operation === "exists") return `${filter.key} exists`;
  return `${filter.key} ${filter.operation === "eq" ? "=" : "!="} ${filter.value}`;
}

async function copyLabel() {
  await copy(props.label);
  toast.add({ title: "Copied the group" });
}

const items = computed<DropdownMenuItem[][]>(() => {
  const { groups, query, actions } = props;
  const disabled = !canNarrow(query);
  const only = groups.map((group) => groupFilter(query, group, "eq"));
  const without = groups.map((group) => groupFilter(query, group, "neq"));
  const item = (label: string, icon: string, filters: Filter[]): DropdownMenuItem => ({
    label,
    icon,
    disabled,
    onSelect: () => actions((current) => withGroup(current, filters)),
  });
  return [
    ...(disabled ? [[{ type: "label" as const, label: "Switch the filters to AND to filter by group" }]] : []),
    [
      ...(only.length > 1 ? [item("Filter to this group", FilterIcon, only)] : []),
      ...only.map((filter) => item(filterLabel(filter), FilterIcon, [filter])),
      ...without.map((filter) => item(filterLabel(filter), FilterXIcon, [filter])),
    ],
    [{ label: "Copy", icon: CopyIcon, onSelect: () => void copyLabel() }],
  ];
});
</script>

<template>
  <UDropdownMenu v-model:open="open" :items="items" :content="{ align: 'start', side: 'bottom', sideOffset: 4 }" :ui="{ content: 'min-w-52 max-w-96', itemLabel: 'truncate font-mono text-xs', itemLeadingIcon: 'size-3.5 text-(--ui-text-muted)' }">
    <button
      type="button"
      class="inline-flex size-5 shrink-0 items-center justify-center rounded text-(--ui-text-muted) hover:bg-(--ui-bg-accented) hover:text-(--ui-text)"
      :class="open && 'bg-(--ui-bg-accented)'"
      :aria-label="`Actions for ${label}`"
      @click.stop
    >
      <Icon :icon="EllipsisIcon" class="size-3.5" />
    </button>
  </UDropdownMenu>
</template>

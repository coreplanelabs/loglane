<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import type { TabEmptyCopy } from "~/composables/useListEmpty";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, ListFilterIcon, RefreshCcwIcon, RotateCcwIcon, TablePropertiesIcon } from "~/utils/icons";
import type { ListFilterProperty } from "~/utils/list-filters";
import type { RecordListSort } from "~/utils/record-list";
import FilterMenu from "./FilterMenu.vue";
import InlineSearch from "./InlineSearch.vue";

// A list's toolbar: preset tabs (the app's standard Tabs, icon per tab) on the left (or the bulk bar while rows are
// selected), then search, filter, sort, columns and reload as quiet icons on the right. Every control is
// optional: leave out its prop and it does not show. `F` opens the filter menu.
export type TablePreset = { id: string; label: string; icon: string; description?: string; empty?: TabEmptyCopy };
export type TableSortOption = { key: string; label: string };

// The slice of a TanStack table the columns menu needs, so callers pass `tableRef?.tableApi` as it is.
type ColumnsApi = {
  getAllColumns(): Array<{ id: string; getCanHide(): boolean; getIsVisible(): boolean; toggleVisibility(value?: boolean): void }>;
};

const query = defineModel<string>("query");

const props = withDefaults(
  defineProps<{
    searchLabel?: string;
    presets?: TablePreset[];
    activePreset?: string;
    // How many rows a preset holds, shown beside its label; null hides the count.
    presetCount?: (id: string) => number | null;
    selecting?: boolean;
    filtersActive?: boolean;
    filterProperties?: ListFilterProperty[];
    filterValues?: Partial<Record<string, string>>;
    filterCounts?: (key: string) => Map<string, number> | null;
    sortOptions?: TableSortOption[];
    sort?: RecordListSort;
    customSort?: boolean;
    columns?: ColumnsApi | null;
    columnLabel?: (id: string) => string;
    reload?: boolean;
    reloading?: boolean;
  }>(),
  {
    searchLabel: "Search",
    presets: () => [],
    activePreset: undefined,
    presetCount: undefined,
    filterProperties: undefined,
    filterValues: () => ({}),
    filterCounts: undefined,
    sortOptions: () => [],
    sort: undefined,
    columns: undefined,
    columnLabel: undefined,
    reload: false,
  },
);

const emit = defineEmits<{ preset: [id: string]; filter: [key: string, raw: string]; sort: [sort: RecordListSort | null]; refresh: [] }>();
defineSlots<{ bulk?: () => unknown; start?: () => unknown; end?: () => unknown }>();

const filtersOpen = ref(false);
const label = (id: string) => props.columnLabel?.(id) ?? id;

// A new order starts newest first; picking the current one again keeps its direction.
const sortItems = computed(() => {
  const current = props.sort;
  const keys = [...props.sortOptions].map((option) => ({
    label: option.label,
    type: "checkbox" as const,
    checked: current?.key === option.key,
    onSelect: () => emit("sort", { key: option.key, direction: current?.key === option.key ? current.direction : "desc" }),
  }));
  if (!current) return [keys];
  const directions = (["asc", "desc"] as const).map((direction) => ({
    label: direction === "asc" ? "Ascending" : "Descending",
    icon: direction === "asc" ? ArrowUpIcon : ArrowDownIcon,
    type: "checkbox" as const,
    checked: current.direction === direction,
    onSelect: () => emit("sort", { key: current.key, direction }),
  }));
  const reset = props.customSort ? [[{ label: "Default order", icon: RotateCcwIcon, onSelect: () => emit("sort", null) }]] : [];
  return [keys, directions, ...reset];
});

// Read during render, not cached: column visibility lives in the table's own state.
function columnItems() {
  return [
    (props.columns?.getAllColumns() ?? [])
      .filter((column) => column.getCanHide())
      .map((column) => ({
        label: label(column.id),
        type: "checkbox" as const,
        checked: column.getIsVisible(),
        onUpdateChecked: (checked: boolean) => column.toggleVisibility(!!checked),
        onSelect: (event?: Event) => event?.preventDefault(),
      })),
  ];
}

onMounted(() => {
  if (!props.filterProperties) return;
  const handler = (event: KeyboardEvent) => {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return;
    if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector("[role='dialog']")) return;
    if (event.key === "f") {
      event.preventDefault();
      filtersOpen.value = true;
    }
  };
  window.addEventListener("keydown", handler);
  onUnmounted(() => window.removeEventListener("keydown", handler));
});

const quietIcon = "text-(--ui-text-dimmed) hover:text-(--ui-text-muted)";
const onIcon = "text-primary outline-primary/25 hover:bg-primary/10 active:bg-primary/10";
</script>

<template>
  <!-- Ghost controls at both ends reach past the band's gutter by their own padding, so the first tab's label and
       the last icon line up with the table's text, not with their hover boxes. -->
  <div class="-mr-1.5 -ml-2.5 flex min-h-8 items-center justify-between gap-3 overflow-x-auto">
    <div class="flex min-w-0 items-center gap-2">
      <slot v-if="selecting" name="bulk" />
      <template v-else>
        <!-- Preset tabs are the app's one tab design (the Explorer results tabs): default TabsList, an icon per tab. -->
        <div v-if="presets.length" class="tabs-scroll min-w-0 pl-2.5">
          <Tabs :model-value="activePreset" @update:model-value="(id) => emit('preset', String(id))">
            <TabsList>
              <UTooltip v-for="preset in presets" :key="preset.id" :text="preset.description" :disabled="!preset.description" :delay-duration="600">
                <TabsTrigger :value="preset.id">
                  <Icon :icon="preset.icon" />{{ preset.label }}
                  <span v-if="presetCount && presetCount(preset.id) !== null" class="font-mono tabular-nums text-(--ui-text-dimmed)">{{ presetCount(preset.id) }}</span>
                </TabsTrigger>
              </UTooltip>
            </TabsList>
          </Tabs>
        </div>
        <slot name="start" />
      </template>
    </div>

    <div class="flex shrink-0 items-center">
      <slot name="end" />
      <InlineSearch v-if="query !== undefined" v-model="query" :label="searchLabel" />

      <FilterMenu v-if="filterProperties" v-model:open="filtersOpen" :properties="filterProperties" :filters="filterValues" :counts="filterCounts" align="end" @update="(key, raw) => emit('filter', key, raw)">
        <UTooltip text="Filter" :kbds="['F']">
          <Button variant="ghost" size="icon-sm" aria-label="Filter" :class="filtersActive ? onIcon : quietIcon">
            <Icon :icon="ListFilterIcon" />
          </Button>
        </UTooltip>
      </FilterMenu>

      <UDropdownMenu v-if="sortOptions.length" :items="sortItems" :content="{ align: 'end' }">
        <UTooltip text="Sort">
          <Button variant="ghost" size="icon-sm" aria-label="Sort" :class="customSort ? onIcon : quietIcon">
            <Icon :icon="ArrowUpDownIcon" />
          </Button>
        </UTooltip>
      </UDropdownMenu>

      <UDropdownMenu v-if="columns" :items="columnItems()" :content="{ align: 'end' }">
        <UTooltip text="Columns">
          <Button variant="ghost" size="icon-sm" aria-label="Columns" :class="quietIcon"><Icon :icon="TablePropertiesIcon" /></Button>
        </UTooltip>
      </UDropdownMenu>

      <UTooltip v-if="reload" text="Reload">
        <Button variant="ghost" size="icon-sm" aria-label="Reload" :class="quietIcon" @click="emit('refresh')">
          <Icon :icon="RefreshCcwIcon" :class="reloading && 'animate-spin'" />
        </Button>
      </UTooltip>
    </div>
  </div>
</template>

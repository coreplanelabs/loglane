<script setup lang="ts">
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuFilter,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Icon } from "~/components/ui/icon";
import { CheckIcon } from "~/utils/icons";
import { filterAllowsSeveral, formatListFilter, type ListFilterOption, type ListFilterProperty, parseListFilter, toggleListFilterValue } from "~/utils/list-filters";
import FilterMenuOption from "./FilterMenuOption.vue";

// The Add filter menu lists each filter with its values in a submenu; a chip's picker (`property`) lists the
// values of its one filter. Typing in the Add filter menu lists every matching value flat, under its filter's
// name. The Add filter menu closes after each pick, so filters go on one at a time; a chip's picker stays open
// to tick several values. The trigger is the default slot.
const props = withDefaults(
  defineProps<{
    properties: ListFilterProperty[];
    filters: Partial<Record<string, string>>;
    counts?: (key: string) => Map<string, number> | null;
    property?: ListFilterProperty;
    align?: "start" | "center" | "end";
  }>(),
  { align: "start", counts: undefined, property: undefined },
);

const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ update: [key: string, raw: string] }>();

const searchTerm = ref("");
const subTerms = ref<Record<string, string>>({});
watch(open, (isOpen) => {
  if (isOpen) return;
  searchTerm.value = "";
  subTerms.value = {};
});

function select(property: ListFilterProperty, option: ListFilterOption, event: Event, adding: boolean) {
  const current = props.filters[property.key];
  if (filterAllowsSeveral(property) && (props.property !== undefined || adding)) {
    const next = toggleListFilterValue(current, option.value);
    // Unticking the last value removes the filter, and a chip's picker goes with its chip.
    if (next && props.property !== undefined) event.preventDefault();
    emit("update", property.key, next);
    return;
  }
  const negated = props.property !== undefined && (parseListFilter(current)?.negated ?? false);
  emit("update", property.key, formatListFilter({ values: [option.value], negated }));
}

const matching = (options: ListFilterOption[], term: string | undefined) => {
  const needle = term?.trim().toLowerCase() ?? "";
  return needle ? options.filter((option) => option.label.toLowerCase().includes(needle)) : options;
};
const picked = (property: ListFilterProperty) => parseListFilter(props.filters[property.key])?.values ?? [];

const listed = computed(() => props.properties.filter((property) => property.menu !== false && (property.flag || property.options.length > 0)));
const valueFilters = computed(() => listed.value.filter((property) => !property.flag));
const flags = computed(() => listed.value.filter((property) => property.flag));

// Counts are read only while the menu shows them.
const counts = computed(() => (open.value && props.counts ? new Map(listed.value.map((property) => [property.key, props.counts?.(property.key) ?? null])) : null));
const countOf = (property: ListFilterProperty, option: ListFilterOption) => counts.value?.get(property.key)?.get(option.value);

const results = computed(() => {
  const term = searchTerm.value.trim().toLowerCase();
  if (props.property || !term) return [];
  return valueFilters.value
    .map((property) => ({ property, options: property.label.toLowerCase().includes(term) ? property.options : matching(property.options, term) }))
    .filter((group) => group.options.length);
});
const shownFlags = computed(() => {
  const term = searchTerm.value.trim().toLowerCase();
  if (props.property) return [];
  if (!term) return flags.value;
  return flags.value.filter((flag) => flag.label.toLowerCase().includes(term));
});
const pickerOptions = computed(() => (props.property ? matching(props.property.options, searchTerm.value) : []));
const nothingMatches = computed(
  () => !!searchTerm.value.trim() && (props.property ? pickerOptions.value.length === 0 : results.value.length === 0 && shownFlags.value.length === 0),
);
</script>

<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child>
      <slot />
    </DropdownMenuTrigger>
    <DropdownMenuContent :align="align" :class="property ? 'w-60' : 'w-56'">
      <DropdownMenuFilter v-model="searchTerm" :placeholder="property ? 'Filter…' : 'Add filter…'" />
      <template v-if="property">
        <FilterMenuOption
          v-for="option in pickerOptions"
          :key="option.value"
          :option="option"
          :checked="picked(property).includes(option.value)"
          :checkable="filterAllowsSeveral(property)"
          :count="countOf(property, option)"
          @select="(event, adding) => select(property!, option, event, adding)"
        />
      </template>
      <template v-else-if="searchTerm.trim()">
        <template v-for="(group, index) in results" :key="group.property.key">
          <DropdownMenuSeparator v-if="index > 0" />
          <FilterMenuOption
            v-for="option in group.options"
            :key="option.value"
            :option="option"
            :group="group.property.label"
            :checked="picked(group.property).includes(option.value)"
            :checkable="filterAllowsSeveral(group.property)"
            :count="countOf(group.property, option)"
            @select="(event, adding) => select(group.property, option, event, adding)"
          />
        </template>
      </template>
      <DropdownMenuItem v-else-if="!listed.length" disabled>Nothing to filter by yet</DropdownMenuItem>
      <template v-else>
        <DropdownMenuSub v-for="filter in valueFilters" :key="filter.key">
          <DropdownMenuSubTrigger :text-value="filter.label">
            <Icon :icon="filter.icon" />
            <span class="min-w-0 flex-1 truncate">{{ filter.label }}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent class="w-60">
            <DropdownMenuFilter v-model="subTerms[filter.key]" placeholder="Filter…" />
            <FilterMenuOption
              v-for="option in matching(filter.options, subTerms[filter.key])"
              :key="option.value"
              :option="option"
              :checked="picked(filter).includes(option.value)"
              :checkable="filterAllowsSeveral(filter)"
              :count="countOf(filter, option)"
              @select="(event, adding) => select(filter, option, event, adding)"
            />
            <p v-if="matching(filter.options, subTerms[filter.key]).length === 0" class="p-2.5 text-center text-[13px] text-(--ui-text-muted)">No value matches “{{ subTerms[filter.key] }}”.</p>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </template>
      <template v-if="shownFlags.length">
        <DropdownMenuSeparator v-if="searchTerm.trim() ? results.length : valueFilters.length" />
        <DropdownMenuItem
          v-for="flag in shownFlags"
          :key="flag.key"
          :text-value="flag.label"
          :disabled="flag.options[0]?.held"
          class="data-disabled:cursor-default data-disabled:opacity-40"
          @select="emit('update', flag.key, flag.options[0]?.value ?? '')"
        >
          <Icon :icon="flag.icon" />
          <span class="min-w-0 flex-1 truncate">{{ flag.label }}</span>
          <Icon v-if="flag.options[0]?.held" :icon="CheckIcon" class="size-3.5" />
        </DropdownMenuItem>
      </template>
      <p v-if="nothingMatches" class="p-2.5 text-center text-[13px] text-(--ui-text-muted)">No filter matches “{{ searchTerm }}”.</p>
    </DropdownMenuContent>
  </DropdownMenu>
</template>

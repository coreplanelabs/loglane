<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { Icon } from "~/components/ui/icon";
import { XIcon } from "~/utils/icons";
import {
  filterAllowsNegation,
  type ListFilterProperty,
  listFilterOperator,
  listFilterValueText,
  negateListFilter,
  orderListFilterOptions,
  parseListFilter,
} from "~/utils/list-filters";
import FilterMenu from "./FilterMenu.vue";
import FilterOptionMark from "./FilterOptionMark.vue";

// One filter that is on, read as a sentence: View, is any of, 2 views. Its operator and its values each open a
// menu, and its x removes it. The segments sit in one outlined group, split by hairlines.
const props = withDefaults(
  defineProps<{
    property: ListFilterProperty;
    value: string;
    properties: ListFilterProperty[];
    filters: Partial<Record<string, string>>;
    counts?: (key: string) => Map<string, number> | null;
  }>(),
  { counts: undefined },
);
const emit = defineEmits<{ update: [key: string, raw: string] }>();

const filter = computed(() => parseListFilter(props.value));
const options = computed(() => orderListFilterOptions(props.property, filter.value?.values ?? []));
const negated = computed(() => filter.value?.negated ?? false);
const operator = (isNegated: boolean) => listFilterOperator(options.value.length, isNegated);
const valueText = computed(() => listFilterValueText(props.property, options.value));

const SEGMENT = "flex h-full items-center gap-1 px-2 text-xs";
</script>

<template>
  <div class="flex h-6 max-w-full items-stretch divide-x divide-(--ui-border) overflow-hidden rounded-md text-(--ui-text-muted) shadow-hairline">
    <span :class="SEGMENT">
      <Icon :icon="property.icon" class="size-3.5 text-(--ui-text-dimmed)" />
      <span class="text-(--ui-text)">{{ property.label }}</span>
    </span>
    <template v-if="!property.flag">
      <DropdownMenu v-if="filterAllowsNegation(property)">
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="xs" class="rounded-none text-(--ui-text-muted) data-[state=open]:bg-accent" :aria-label="`Change how ${property.label} matches`">
            {{ operator(negated) }}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuCheckboxItem v-for="choice in [false, true]" :key="String(choice)" :model-value="negated === choice" @select="emit('update', property.key, negateListFilter(value, choice))">
            {{ operator(choice) }}
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <span v-else :class="SEGMENT">{{ operator(negated) }}</span>
      <FilterMenu :properties="properties" :filters="filters" :counts="counts" :property="property" @update="(key, raw) => emit('update', key, raw)">
        <Button variant="ghost" size="xs" class="min-w-0 shrink rounded-none text-(--ui-text) data-[state=open]:bg-accent" :aria-label="`Change ${property.label} filter`">
          <FilterOptionMark v-if="options.length === 1 && options[0]" :option="options[0]" />
          <span class="truncate">{{ valueText }}</span>
        </Button>
      </FilterMenu>
    </template>
    <UTooltip text="Remove filter" :delay-duration="300">
      <Button variant="ghost" size="icon-xs" class="rounded-none text-(--ui-text-dimmed) hover:text-(--ui-text)" :aria-label="`Remove ${property.label} filter`" @click="emit('update', property.key, '')">
        <Icon :icon="XIcon" class="size-3" />
      </Button>
    </UTooltip>
  </div>
</template>

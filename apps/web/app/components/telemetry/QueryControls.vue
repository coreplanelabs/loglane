<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { telemetryBuilderContextKey } from "~/composables/telemetry/telemetryContext";
import { LayersIcon, ListFilterIcon, XIcon } from "~/utils/icons";
import type { ExplorerQuery, Filter, ValueType } from "~/utils/telemetry/query";
import KeyPicker from "./builder/KeyPicker.vue";
import KeyTypeMark from "./builder/KeyTypeMark.vue";
import QueryFilterChip from "./QueryFilterChip.vue";

// Filter and group a query in place, without Explorer's full builder: a row of filter chips with + Filter,
// then the group-bys with + Group by. The pickers read keys and values over the query's own range.
const query = defineModel<ExplorerQuery>({ required: true });
provide(telemetryBuilderContextKey, { query });

const MAX_FILTERS = 20;
const MAX_GROUP_BYS = 3;

const setFilters = (filters: Filter[]) => (query.value = { ...query.value, filters });
const updateFilter = (index: number, filter: Filter) => setFilters(query.value.filters.map((entry, at) => (at === index ? filter : entry)));
const removeFilter = (index: number) => setFilters(query.value.filters.filter((_, at) => at !== index));
const addFilter = (picked: { key: string; type: ValueType }) => setFilters([...query.value.filters, { key: picked.key, type: picked.type, operation: "eq" }]);

function addGroupBy(picked: { key: string; type: ValueType }) {
  if (query.value.groupBys.some((groupBy) => groupBy.value === picked.key)) return;
  query.value = { ...query.value, groupBys: [...query.value.groupBys, { value: picked.key, type: picked.type }] };
}
const removeGroupBy = (index: number) => (query.value = { ...query.value, groupBys: query.value.groupBys.filter((_, at) => at !== index) });
const toggleCombination = () => (query.value = { ...query.value, filterCombination: query.value.filterCombination === "and" ? "or" : "and" });
</script>

<template>
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="flex w-20 shrink-0 items-center gap-1.5 text-xs text-(--ui-text-muted)"><Icon :icon="ListFilterIcon" class="size-3.5 text-(--ui-text-dimmed)" />Filter</span>
      <template v-for="(filter, index) in query.filters" :key="index">
        <UTooltip v-if="index > 0" text="Select to switch between AND and OR" :delay-duration="300">
          <button type="button" class="rounded px-1 text-[10px] font-semibold uppercase tracking-wide text-(--ui-text-dimmed) hover:text-(--ui-text)" @click="toggleCombination">
            {{ query.filterCombination }}
          </button>
        </UTooltip>
        <QueryFilterChip :model-value="filter" @update:model-value="updateFilter(index, $event)" @remove="removeFilter(index)" />
      </template>
      <KeyPicker @pick="addFilter">
        <Button variant="ghost" size="xs" class="text-(--ui-text-muted)" :disabled="query.filters.length >= MAX_FILTERS">{{ query.filters.length ? "Add" : "Add a filter" }}</Button>
      </KeyPicker>
    </div>
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="flex w-20 shrink-0 items-center gap-1.5 text-xs text-(--ui-text-muted)"><Icon :icon="LayersIcon" class="size-3.5 text-(--ui-text-dimmed)" />Group by</span>
      <div v-for="(groupBy, index) in query.groupBys" :key="groupBy.value" class="flex h-6 items-stretch divide-x divide-(--ui-border) overflow-hidden rounded-md shadow-hairline">
        <span class="flex items-center gap-1.5 px-2 font-mono text-xs text-(--ui-text)"><KeyTypeMark :type="groupBy.type" />{{ groupBy.value }}</span>
        <Button variant="ghost" size="icon-xs" class="rounded-none text-(--ui-text-dimmed) hover:text-(--ui-text)" :aria-label="`Stop grouping by ${groupBy.value}`" @click="removeGroupBy(index)">
          <Icon :icon="XIcon" class="size-3" />
        </Button>
      </div>
      <KeyPicker @pick="addGroupBy">
        <Button variant="ghost" size="xs" class="text-(--ui-text-muted)" :disabled="query.groupBys.length >= MAX_GROUP_BYS">{{ query.groupBys.length ? "Add" : "Add a group" }}</Button>
      </KeyPicker>
    </div>
  </div>
</template>

<script setup lang="ts">
import { SECTION_TOOLTIPS } from "~/utils/telemetry/labels";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { ListFilterIcon, PlusIcon } from "~/utils/icons";
import BuilderSection from "./BuilderSection.vue";
import FilterCard from "./FilterCard.vue";
import KeyPicker from "./KeyPicker.vue";
import type { ExplorerQuery, Filter, ValueType } from "~/utils/telemetry/query";

const MAX_FILTERS = 50;

const query = defineModel<ExplorerQuery>({ required: true });
const open = ref(true);

function setFilters(filters: Filter[]) {
  query.value = { ...query.value, filters };
}

const update = (index: number, filter: Filter) => setFilters(query.value.filters.map((entry, at) => (at === index ? filter : entry)));
const remove = (index: number) => setFilters(query.value.filters.filter((_, at) => at !== index));

function add(picked: { key: string; type: ValueType }) {
  open.value = true;
  setFilters([...query.value.filters, { key: picked.key, type: picked.type, operation: "eq" }]);
}

function toggleCombination() {
  query.value = { ...query.value, filterCombination: query.value.filterCombination === "and" ? "or" : "and" };
}
</script>

<template>
  <BuilderSection :tooltip="SECTION_TOOLTIPS.filter" v-model:open="open" title="Filter" :icon="ListFilterIcon" :count="query.filters.length">
    <template #add>
      <KeyPicker align="end" @pick="add">
        <Button variant="ghost" size="xs" class="text-(--ui-text-muted)" :disabled="query.filters.length >= MAX_FILTERS"><Icon :icon="PlusIcon" />Add</Button>
      </KeyPicker>
    </template>
    <div v-if="query.filters.length > 1" class="flex flex-col gap-2">
      <UTooltip text="Select to switch between AND and OR">
        <button
          type="button"
          class="self-start rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-(--ui-text-highlighted) shadow-hairline hover:bg-(--ui-bg-hover)"
          :aria-label="`Events match ${query.filterCombination === 'and' ? 'every' : 'any'} filter. Switch to ${query.filterCombination === 'and' ? 'OR' : 'AND'}`"
          @click="toggleCombination"
        >
          {{ query.filterCombination }}
        </button>
      </UTooltip>
      <div class="flex flex-col gap-2 border-l-2 border-(--ui-border-accented) pl-2">
        <FilterCard v-for="(filter, index) in query.filters" :key="index" :model-value="filter" @update:model-value="update(index, $event)" @remove="remove(index)" />
      </div>
    </div>
    <FilterCard v-for="(filter, index) in query.filters.length === 1 ? query.filters : []" :key="index" :model-value="filter" @update:model-value="update(index, $event)" @remove="remove(index)" />
  </BuilderSection>
</template>

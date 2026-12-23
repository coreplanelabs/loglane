<script setup lang="ts">
import { ChartColumnIcon } from "~/utils/icons";
import { SECTION_TOOLTIPS } from "~/utils/telemetry/labels";
import BuilderSection from "./BuilderSection.vue";
import CalculationCard from "./CalculationCard.vue";
import type { Calculation, ExplorerQuery } from "~/utils/telemetry/query";

const MAX_CALCULATIONS = 10;

const query = defineModel<ExplorerQuery>({ required: true });

function setCalculations(calculations: Calculation[]) {
  query.value = { ...query.value, calculations };
}

const update = (index: number, calculation: Calculation) => setCalculations(query.value.calculations.map((entry, at) => (at === index ? calculation : entry)));
const remove = (index: number) => setCalculations(query.value.calculations.filter((_, at) => at !== index));
const add = () => setCalculations([...query.value.calculations, { operator: "count" }]);
</script>

<template>
  <BuilderSection :tooltip="SECTION_TOOLTIPS.visualize" title="Visualize" :icon="ChartColumnIcon" :count="query.calculations.length" :can-add="query.calculations.length < MAX_CALCULATIONS" @add="add">
    <CalculationCard
      v-for="(calculation, index) in query.calculations"
      :key="index"
      :model-value="calculation"
      @update:model-value="update(index, $event)"
      @remove="remove(index)"
    />
    <p v-if="query.calculations.length === 0" class="text-xs text-(--ui-text-dimmed)">With no calculation, the query counts events.</p>
  </BuilderSection>
</template>

<script setup lang="ts">
import { DatabaseIcon } from "~/utils/icons";
import { SECTION_TOOLTIPS } from "~/utils/telemetry/labels";
import { Badge } from "~/components/ui/badge";
import BuilderSection from "./BuilderSection.vue";
import DatasetPicker from "./DatasetPicker.vue";
import type { ExplorerQuery } from "~/utils/telemetry/query";

const query = defineModel<ExplorerQuery>({ required: true });

const datasets = computed({
  get: () => query.value.datasets,
  set: (datasets: string[]) => {
    query.value = { ...query.value, datasets };
  },
});
</script>

<template>
  <BuilderSection :tooltip="SECTION_TOOLTIPS.datasets" title="Datasets" :icon="DatabaseIcon" :count="datasets.length" :addable="false">
    <DatasetPicker v-model="datasets">
      <button type="button" class="flex min-h-8 w-full flex-wrap items-center gap-1 rounded-md p-1 text-left shadow-hairline hover:bg-(--ui-bg-hover)">
        <Badge v-for="dataset in datasets" :key="dataset"><span class="truncate">{{ dataset }}</span></Badge>
        <span v-if="datasets.length === 0" class="px-1.5 text-xs text-(--ui-text-dimmed)">All datasets</span>
      </button>
    </DatasetPicker>
  </BuilderSection>
</template>

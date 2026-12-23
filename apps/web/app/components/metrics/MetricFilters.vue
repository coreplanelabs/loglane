<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import { PlusIcon, XIcon } from "~/utils/icons";
import type { Filter } from "~/utils/telemetry/query";

// Attribute filters for one metric: key, equals or not, value. The keys are the metric's own.
const props = defineProps<{ keys: Array<{ key: string; type: Filter["type"] }> }>();
const filters = defineModel<Filter[]>({ required: true });

const keyItems = computed(() => props.keys.map((key) => ({ label: key.key, value: key.key })));
const operationItems = [
  { label: "is", value: "eq" },
  { label: "is not", value: "neq" },
  { label: "exists", value: "exists" },
];

function add() {
  const first = props.keys[0];
  if (first) filters.value = [...filters.value, { key: first.key, type: first.type, operation: "eq", value: "" }];
}
function change(index: number, patch: Partial<Filter>) {
  filters.value = filters.value.map((filter, at) => {
    if (at !== index) return filter;
    const next = { ...filter, ...patch };
    if (patch.key) next.type = props.keys.find((key) => key.key === patch.key)?.type ?? "string";
    return next;
  });
}
const remove = (index: number) => (filters.value = filters.value.filter((_, at) => at !== index));
</script>

<template>
  <div class="flex flex-col gap-2">
    <div v-for="(filter, index) in filters" :key="index" class="flex items-center gap-1.5">
      <USelect :model-value="filter.key" :items="keyItems" size="sm" class="w-48" aria-label="Filter key" @update:model-value="change(index, { key: String($event) })" />
      <USelect :model-value="filter.operation" :items="operationItems" size="sm" class="w-24" aria-label="Filter operation" @update:model-value="change(index, { operation: $event as Filter['operation'] })" />
      <Input v-if="filter.operation !== 'exists'" :model-value="filter.value ?? ''" class="h-8 w-40" placeholder="Value" aria-label="Filter value" @update:model-value="change(index, { value: String($event) })" />
      <Button variant="ghost" size="icon-xs" aria-label="Remove filter" @click="remove(index)"><Icon :icon="XIcon" /></Button>
    </div>
    <Button variant="ghost" size="xs" class="self-start" :disabled="keys.length === 0" @click="add"><Icon :icon="PlusIcon" />Filter</Button>
  </div>
</template>

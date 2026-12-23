<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { XIcon } from "~/utils/icons";
import { OPERATION_DESCRIPTIONS, OPERATION_LABELS, operationsFor } from "~/utils/telemetry/labels";
import { type Filter, type FilterOperation, operationTakesValue, type ValueType } from "~/utils/telemetry/query";
import KeyPicker from "./builder/KeyPicker.vue";
import KeyTypeMark from "./builder/KeyTypeMark.vue";
import OptionMenu from "./builder/OptionMenu.vue";
import ValuePicker from "./builder/ValuePicker.vue";

// One explorer filter as a chip, in the lists' chip style: key, comparison and value each open their
// picker in place, and x removes it. The pickers are Explorer's, so keys and values come from the data.
const filter = defineModel<Filter>({ required: true });
const emit = defineEmits<{ remove: [] }>();

const SEGMENT = "rounded-none text-(--ui-text) data-[state=open]:bg-accent";

const operations = computed(() => operationsFor(filter.value.type).map((value) => ({ value, label: OPERATION_LABELS[value], description: OPERATION_DESCRIPTIONS[value] })));
const operation = computed<FilterOperation>({
  get: () => filter.value.operation,
  set: (value) => {
    const next: Filter = { ...filter.value, operation: value };
    if (!operationTakesValue(value)) delete next.value;
    filter.value = next;
  },
});
const value = computed({
  get: () => filter.value.value,
  set: (next: string | undefined) => {
    filter.value = { ...filter.value, value: next };
  },
});
const multiple = computed(() => filter.value.operation === "in" || filter.value.operation === "not_in");
const valueLabel = computed(() => {
  const picked = (filter.value.value ?? "").split(",").filter((entry) => entry.trim());
  if (!multiple.value || picked.length < 2) return filter.value.value;
  return `${picked.length} values`;
});

function pickKey(picked: { key: string; type: ValueType }) {
  const kept = operationsFor(picked.type).includes(filter.value.operation) ? filter.value.operation : "eq";
  filter.value = { key: picked.key, type: picked.type, operation: kept };
}
</script>

<template>
  <div class="flex h-6 max-w-full items-stretch divide-x divide-(--ui-border) overflow-hidden rounded-md text-(--ui-text-muted) shadow-hairline">
    <KeyPicker :current="filter.key" @pick="pickKey">
      <Button variant="ghost" size="xs" :class="[SEGMENT, 'min-w-0 shrink font-mono']" aria-label="Change the filter's key">
        <KeyTypeMark :type="filter.type" />
        <span class="truncate">{{ filter.key }}</span>
      </Button>
    </KeyPicker>
    <OptionMenu v-model="operation" :options="operations" heading="Select a comparison">
      <Button variant="ghost" size="xs" :class="[SEGMENT, 'shrink-0 text-(--ui-text-muted)']" aria-label="Change the comparison">{{ OPERATION_LABELS[filter.operation] }}</Button>
    </OptionMenu>
    <ValuePicker v-if="operationTakesValue(filter.operation)" v-model="value" :key-name="filter.key" :type="filter.type" :multiple="multiple">
      <Button variant="ghost" size="xs" :class="[SEGMENT, 'min-w-0 shrink font-mono']" aria-label="Change the value">
        <span v-if="valueLabel" class="truncate" :title="filter.value">{{ valueLabel }}</span>
        <span v-else class="font-sans text-(--ui-text-dimmed)">Pick a value</span>
      </Button>
    </ValuePicker>
    <UTooltip text="Remove filter" :delay-duration="300">
      <Button variant="ghost" size="icon-xs" class="rounded-none text-(--ui-text-dimmed) hover:text-(--ui-text)" aria-label="Remove filter" @click="emit('remove')">
        <Icon :icon="XIcon" class="size-3" />
      </Button>
    </UTooltip>
  </div>
</template>

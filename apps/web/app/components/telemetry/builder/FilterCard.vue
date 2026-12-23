<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { XIcon } from "~/utils/icons";
import KeyPicker from "./KeyPicker.vue";
import KeyTypeMark from "./KeyTypeMark.vue";
import OptionMenu from "./OptionMenu.vue";
import ValuePicker from "./ValuePicker.vue";
import { BUILDER_FIELD, OPERATION_DESCRIPTIONS, OPERATION_LABELS, operationsFor } from "~/utils/telemetry/labels";
import { type Filter, type FilterOperation, operationTakesValue, type ValueType } from "~/utils/telemetry/query";

const filter = defineModel<Filter>({ required: true });
defineEmits<{ remove: [] }>();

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
  return `${picked.length} values (${filter.value.operation === "in" ? "match any" : "match none"})`;
});

function pickKey(picked: { key: string; type: ValueType }) {
  const operation = operationsFor(picked.type).includes(filter.value.operation) ? filter.value.operation : "eq";
  filter.value = { key: picked.key, type: picked.type, operation };
}
</script>

<template>
  <div class="rounded-md px-1.5 py-1 shadow-hairline">
    <div class="flex items-center justify-between gap-2">
      <KeyPicker :current="filter.key" @pick="pickKey">
        <button type="button" :class="[BUILDER_FIELD, 'min-w-0']">
          <template v-if="filter.key">
            <KeyTypeMark :type="filter.type" />
            <span class="truncate">{{ filter.key }}</span>
          </template>
          <span v-else class="text-(--ui-text-dimmed)">Select a key</span>
        </button>
      </KeyPicker>
      <Button variant="ghost" size="icon-xs" aria-label="Remove filter" class="text-(--ui-text-muted)" @click="$emit('remove')">
        <Icon :icon="XIcon" />
      </Button>
    </div>
    <div class="flex min-w-0 items-center gap-1">
      <OptionMenu v-model="operation" :options="operations" heading="Select a comparison">
        <button type="button" :class="[BUILDER_FIELD, 'shrink-0 text-[11px] font-medium']">{{ OPERATION_LABELS[filter.operation] }}</button>
      </OptionMenu>
      <ValuePicker
        v-if="operationTakesValue(filter.operation)"
        v-model="value"
        :key-name="filter.key"
        :type="filter.type"
        :multiple="multiple"
      >
        <button type="button" :class="[BUILDER_FIELD, 'min-w-0']" :disabled="!filter.key">
          <span v-if="valueLabel" class="truncate" :title="filter.value">{{ valueLabel }}</span>
          <span v-else class="text-(--ui-text-dimmed)">Select a value</span>
        </button>
      </ValuePicker>
    </div>
  </div>
</template>

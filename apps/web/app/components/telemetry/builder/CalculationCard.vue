<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { AtIcon, Delete02Icon, XIcon } from "~/utils/icons";
import KeyPicker from "./KeyPicker.vue";
import KeyTypeMark from "./KeyTypeMark.vue";
import OptionMenu from "./OptionMenu.vue";
import { BUILDER_FIELD, OPERATOR_LABELS, operatorDescription, operatorNeedsNumber } from "~/utils/telemetry/labels";
import { CALCULATION_OPERATORS, type Calculation, type CalculationOperator, operatorTakesKey } from "~/utils/telemetry/query";

const calculation = defineModel<Calculation>({ required: true });
defineEmits<{ remove: [] }>();

// The picker's order: the counts, then the heatmap (the usual first look at a duration), then the rest.
const PICKER_ORDER: readonly CalculationOperator[] = [
  "count",
  "uniq",
  "heatmap",
  ...CALCULATION_OPERATORS.filter((value) => value !== "count" && value !== "uniq" && value !== "heatmap"),
];
const operators = PICKER_ORDER.map((value) => ({
  value,
  label: OPERATOR_LABELS[value],
  description: operatorDescription(value),
  note: !operatorTakesKey(value) ? "Takes no key." : operatorNeedsNumber(value) ? "Takes a number key." : "Takes a key of any type.",
}));

const operator = computed<CalculationOperator>({
  get: () => calculation.value.operator,
  set: (value) => {
    const next: Calculation = { ...calculation.value, operator: value };
    if (!operatorTakesKey(value)) {
      delete next.key;
      delete next.keyType;
    } else if (operatorNeedsNumber(value) && next.keyType && next.keyType !== "number") {
      delete next.key;
      delete next.keyType;
    }
    calculation.value = next;
  },
});

const alias = computed({
  get: () => calculation.value.alias ?? "",
  set: (value: string) => {
    const next = { ...calculation.value };
    if (value.trim()) next.alias = value;
    else delete next.alias;
    calculation.value = next;
  },
});

const naming = ref(false);
const aliasInput = ref<HTMLInputElement | null>(null);
const showAlias = computed(() => naming.value || !!calculation.value.alias);

async function nameCalculation() {
  naming.value = true;
  await nextTick();
  aliasInput.value?.focus();
}

function clearAlias() {
  alias.value = "";
  naming.value = false;
}

function pickKey(picked: { key: string; type: Calculation["keyType"] }) {
  calculation.value = { ...calculation.value, key: picked.key, keyType: picked.type };
}
</script>

<template>
  <div class="rounded-md px-1.5 py-1 shadow-hairline">
    <div class="flex items-center justify-between gap-1">
      <OptionMenu v-model="operator" :options="operators" heading="Select a calculation">
        <button type="button" :class="[BUILDER_FIELD, 'font-medium text-(--ui-text-highlighted)']">{{ OPERATOR_LABELS[calculation.operator] }}</button>
      </OptionMenu>
      <div class="flex shrink-0 items-center">
        <UTooltip text="Name the calculation">
          <Button variant="ghost" size="icon-xs" aria-label="Name the calculation" class="text-(--ui-text-muted)" :disabled="showAlias" @click="nameCalculation">
            <Icon :icon="AtIcon" />
          </Button>
        </UTooltip>
        <Button variant="ghost" size="icon-xs" aria-label="Remove calculation" class="text-(--ui-text-muted)" @click="$emit('remove')">
          <Icon :icon="XIcon" />
        </Button>
      </div>
    </div>
    <template v-if="operatorTakesKey(calculation.operator)">
      <div class="flex items-center gap-2">
        <span class="w-6 shrink-0 pl-1.5 text-[11px] text-(--ui-text-dimmed)">of</span>
        <KeyPicker :numeric="operatorNeedsNumber(calculation.operator)" :current="calculation.key" @pick="pickKey">
          <button type="button" :class="[BUILDER_FIELD, 'min-w-0']">
            <template v-if="calculation.key">
              <KeyTypeMark :type="calculation.keyType ?? 'number'" />
              <span class="truncate">{{ calculation.key }}</span>
            </template>
            <span v-else class="text-(--ui-text-dimmed)">Select a key</span>
          </button>
        </KeyPicker>
      </div>
    </template>
    <!-- Any calculation can be named; the name is its column, legend and axis label. -->
    <div v-if="showAlias" class="group/alias flex items-center gap-1">
      <span class="w-6 shrink-0 pl-1.5 text-[11px] text-(--ui-text-dimmed)">as</span>
      <input
        ref="aliasInput"
        v-model.lazy="alias"
        class="h-6 min-w-0 flex-1 rounded px-1.5 text-xs text-(--ui-text) ring-1 ring-transparent ring-inset transition-shadow placeholder:text-(--ui-text-dimmed) group-hover/alias:ring-primary/50 focus:ring-primary focus:outline-none"
        :class="{ 'ring-primary/50': !alias }"
        placeholder="Name…"
        aria-label="Calculation name"
        @blur="naming = false"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
      />
      <UTooltip text="Remove the name">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Remove the name"
          class="text-(--ui-text-muted) opacity-0 group-focus-within/alias:opacity-100 group-hover/alias:opacity-100 focus-visible:opacity-100"
          @mousedown.prevent
          @click="clearAlias"
        >
          <Icon :icon="Delete02Icon" />
        </Button>
      </UTooltip>
    </div>
  </div>
</template>

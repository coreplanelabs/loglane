<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import {
  CONDITION_FIELD_LABELS,
  CONDITION_FIELDS,
  CONDITION_OPERATION_LABELS,
  CONDITION_OPERATIONS,
  RULE_ACTION_LABELS,
  RULE_ACTIONS,
  VALUELESS_OPERATIONS,
} from "@loglane/telemetry/datasets";
import type { ConditionField, ConditionOperation, DatasetRule, RuleAction, RuleCondition } from "~/utils/datasets-types";
import { ArrowDown01Icon, PlusIcon, TrashIcon } from "~/utils/icons";

// One ingest rule, as a sentence: when every condition matches, do the action. A row of the dataset page's rules
// panel: square, on the page gutter, the list draws the hairlines between rules.
const props = defineProps<{ rule: DatasetRule; index: number; first: boolean; last: boolean }>();
const emit = defineEmits<{ change: [rule: DatasetRule]; move: [delta: -1 | 1]; remove: [] }>();

const fieldItems = CONDITION_FIELDS.map((value) => ({ label: CONDITION_FIELD_LABELS[value], value }));
const operationItems = CONDITION_OPERATIONS.map((value) => ({ label: CONDITION_OPERATION_LABELS[value], value }));
const actionItems = RULE_ACTIONS.map((value) => ({ label: RULE_ACTION_LABELS[value], value }));

const patch = (next: Partial<DatasetRule>) => emit("change", { ...props.rule, ...next });

function changeCondition(at: number, next: Partial<RuleCondition>) {
  patch({ when: props.rule.when.map((condition, index) => (index === at ? { ...condition, ...next } : condition)) });
}
const addCondition = () => patch({ when: [...props.rule.when, { field: "service", operation: "is", value: "" }] });
const removeCondition = (at: number) => patch({ when: props.rule.when.filter((_, index) => index !== at) });

function changeAction(action: RuleAction) {
  const next: DatasetRule = { id: props.rule.id, name: props.rule.name, enabled: props.rule.enabled, disabledAt: props.rule.disabledAt, when: props.rule.when, action };
  if (action === "sample") next.rate = props.rule.rate ?? 10;
  if (action === "mask" || action === "remove") next.keys = props.rule.keys ?? [];
  if (action === "extract") next.pattern = props.rule.pattern ?? "";
  emit("change", next);
}

const keysText = computed({
  get: () => (props.rule.keys ?? []).join(", "),
  set: (value: string) =>
    patch({
      keys: value
        .split(",")
        .map((key) => key.trim())
        .filter(Boolean),
    }),
});

const keepPercent = computed(() => (props.rule.rate ? `${Math.round((100 / props.rule.rate) * 100) / 100}%` : ""));
</script>

<template>
  <section class="flex flex-col gap-3 px-3 py-4 sm:px-6" :class="{ 'opacity-60': !rule.enabled }" :aria-label="rule.name || `Rule ${index + 1}`">
    <header class="flex items-center gap-2">
      <span class="text-xs font-mono tabular-nums text-(--ui-text-dimmed)">{{ index + 1 }}</span>
      <Input :model-value="rule.name" placeholder="Name this rule" maxlength="120" class="h-8 flex-1" aria-label="Rule name" @update:model-value="(value) => patch({ name: String(value ?? '') })" />
      <USwitch :model-value="rule.enabled" size="sm" :label="rule.enabled ? 'Enabled' : 'Disabled'" @update:model-value="(enabled: boolean) => patch({ enabled })" />
      <Timestamp v-if="!rule.enabled && rule.disabledAt" :date="rule.disabledAt" format="relative" action="Disabled" class="text-xs text-(--ui-text-dimmed)" />
      <Button variant="ghost" size="icon-xs" aria-label="Move up" :disabled="first" @click="emit('move', -1)"><Icon :icon="ArrowDown01Icon" class="rotate-180" /></Button>
      <Button variant="ghost" size="icon-xs" aria-label="Move down" :disabled="last" @click="emit('move', 1)"><Icon :icon="ArrowDown01Icon" /></Button>
      <Button variant="ghost" size="icon-xs" aria-label="Delete rule" @click="emit('remove')"><Icon :icon="TrashIcon" /></Button>
    </header>

    <div class="flex flex-col gap-2">
      <p class="text-xs font-medium text-(--ui-text-muted)">{{ rule.when.length ? "When every condition matches" : "For every event" }}</p>
      <div v-for="(condition, at) in rule.when" :key="at" class="flex flex-wrap items-center gap-2">
        <USelect :model-value="condition.field" :items="fieldItems" size="sm" class="w-32" aria-label="Field" @update:model-value="(field: ConditionField) => changeCondition(at, { field })" />
        <Input
          v-if="condition.field === 'attribute'"
          :model-value="condition.key ?? ''"
          placeholder="http.route"
          class="h-8 w-44"
          aria-label="Attribute name"
          @update:model-value="(value) => changeCondition(at, { key: String(value ?? '') })"
        />
        <USelect
          :model-value="condition.operation"
          :items="operationItems"
          size="sm"
          class="w-40"
          aria-label="Operation"
          @update:model-value="(operation: ConditionOperation) => changeCondition(at, { operation })"
        />
        <Input
          v-if="!VALUELESS_OPERATIONS.has(condition.operation)"
          :model-value="condition.value ?? ''"
          :placeholder="condition.operation === 'one_of' ? 'debug, trace' : condition.operation === 'regex' ? '^GET /health' : 'Value'"
          class="h-8 min-w-40 flex-1"
          :class="{ 'font-mono': condition.operation === 'regex' }"
          aria-label="Value"
          @update:model-value="(value) => changeCondition(at, { value: String(value ?? '') })"
        />
        <Button variant="ghost" size="icon-xs" aria-label="Remove condition" @click="removeCondition(at)"><Icon :icon="TrashIcon" /></Button>
      </div>
      <Button variant="ghost" size="xs" class="self-start" @click="addCondition"><Icon :icon="PlusIcon" />Add condition</Button>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <p class="text-xs font-medium text-(--ui-text-muted)">Then</p>
      <USelect :model-value="rule.action" :items="actionItems" size="sm" class="w-64" aria-label="Action" @update:model-value="changeAction" />
      <template v-if="rule.action === 'sample'">
        <span class="text-sm text-(--ui-text-muted)">one in</span>
        <Input
          :model-value="String(rule.rate ?? '')"
          type="number"
          min="2"
          class="h-8 w-24"
          aria-label="Keep one event in"
          @update:model-value="(value) => patch({ rate: Number(value) || undefined })"
        />
        <span class="text-xs text-(--ui-text-muted)">{{ keepPercent }} kept, whole traces together</span>
      </template>
      <Input
        v-else-if="rule.action === 'mask' || rule.action === 'remove'"
        v-model="keysText"
        placeholder="user.email, http.request.header.*"
        class="h-8 min-w-64 flex-1"
        aria-label="Attribute names"
      />
      <Input
        v-else-if="rule.action === 'extract'"
        :model-value="rule.pattern ?? ''"
        placeholder="user=(?<user>\w+)"
        class="h-8 min-w-64 flex-1 font-mono"
        aria-label="Pattern"
        @update:model-value="(value) => patch({ pattern: String(value ?? '') })"
      />
    </div>
    <p v-if="rule.action === 'mask' || rule.action === 'remove'" class="text-xs text-(--ui-text-muted)">Comma-separated attribute names. <code>*</code> matches anything.</p>
    <p v-else-if="rule.action === 'extract'" class="text-xs text-(--ui-text-muted)">A regular expression run on the message. Each named group becomes an attribute.</p>
  </section>
</template>

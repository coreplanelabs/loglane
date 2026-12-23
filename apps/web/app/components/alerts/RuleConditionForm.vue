<script setup lang="ts">
import { MAX_CHECKS_PER_WINDOW, minIntervalFor } from "@loglane/core/alert-schedule";
import { Input } from "~/components/ui/input";
import { ALERT_COMPARATORS, COMPARATOR_LABELS, COMPARATOR_SYMBOLS, NO_DATA_LABELS, NO_DATA_MODES, type RuleDraft } from "~/utils/alerts-types";
import { HistoryIcon, ZapIcon } from "~/utils/icons";

// A rule's condition, read as sentences with the numbers in them: when it breaches, then how often it is
// checked and what opens, resolves and reminds. Shared by the rule page and the new-rule steps.
const draft = defineModel<RuleDraft>({ required: true });
defineProps<{ calculation: string }>();

const comparatorItems = ALERT_COMPARATORS.map((value) => ({ label: `${COMPARATOR_LABELS[value]} (${COMPARATOR_SYMBOLS[value]})`, value }));
const noDataItems = NO_DATA_MODES.map((value) => ({ label: NO_DATA_LABELS[value], value }));

type NumberKey = "threshold" | "windowMinutes" | "evaluationIntervalMinutes" | "consecutiveBreaches" | "consecutiveHealthy" | "renotifyMinutes";
// Keep the draft numeric: a number input hands back a number or a string, depending on the browser and the edit.
const numberModel = (key: NumberKey) =>
  computed({
    get: () => (Number.isFinite(draft.value[key]) ? String(draft.value[key]) : ""),
    set: (value: string | number) => {
      const text = String(value ?? "").trim();
      draft.value = { ...draft.value, [key]: text === "" ? Number.NaN : Number(text) };
    },
  });
const threshold = numberModel("threshold");
const windowMinutes = numberModel("windowMinutes");
const interval = numberModel("evaluationIntervalMinutes");
const breaches = numberModel("consecutiveBreaches");
const healthy = numberModel("consecutiveHealthy");
const renotify = numberModel("renotifyMinutes");

// A new window pulls the check interval into the range it allows, rather than leaving a rule that cannot be saved.
watch(
  () => draft.value.windowMinutes,
  (window) => {
    const current = draft.value.evaluationIntervalMinutes;
    if (!Number.isInteger(window) || window < 1 || !Number.isFinite(current)) return;
    const next = Math.min(Math.max(current, minIntervalFor(window)), window);
    if (next !== current) draft.value = { ...draft.value, evaluationIntervalMinutes: next };
  },
);

const intervalHint = computed(() => {
  const window = draft.value.windowMinutes;
  if (!Number.isInteger(window) || window < 1) return "";
  const shortest = minIntervalFor(window);
  return shortest === window
    ? `${window} with a ${window}-minute window`
    : `${shortest} to ${window} with a ${window}-minute window, at most ${MAX_CHECKS_PER_WINDOW} checks per window`;
});

const NUMBER = "h-8 w-20 px-2 text-center font-mono tabular-nums";
</script>

<template>
  <PanelStack>
    <Panel title="When to alert" :icon="ZapIcon">
      <p class="flex flex-wrap items-center gap-x-2 gap-y-2.5 text-sm leading-8 text-(--ui-text)">
        <span>Alert when</span>
        <span class="rounded-md bg-(--ui-bg-elevated) px-2 py-0.5 font-mono text-sm text-(--ui-text-highlighted)">{{ calculation }}</span>
        <span>is</span>
        <USelect v-model="draft.comparator" :items="comparatorItems" class="w-48" aria-label="Comparison" />
        <Input v-model="threshold" type="number" step="any" :class="[NUMBER, 'w-28']" aria-label="Threshold" />
        <span>over the last</span>
        <Input v-model="windowMinutes" type="number" min="1" max="1440" :class="NUMBER" aria-label="Window in minutes" />
        <span>minutes.</span>
      </p>
    </Panel>

    <Panel title="Checks and incidents" :icon="HistoryIcon" flush>
      <ul class="divide-y divide-(--ui-border) text-sm text-(--ui-text)">
        <li class="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-3 sm:px-6">
          <span>Check every</span>
          <Input v-model="interval" type="number" min="1" max="1440" :class="NUMBER" aria-label="Check interval in minutes" />
          <span>minutes.</span>
          <span v-if="intervalHint" class="ml-auto text-xs text-(--ui-text-muted)">{{ intervalHint }}</span>
        </li>
        <li class="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-3 sm:px-6">
          <span>Open an incident after</span>
          <Input v-model="breaches" type="number" min="1" max="60" :class="NUMBER" aria-label="Breaching checks in a row" />
          <span>breaching checks in a row.</span>
        </li>
        <li class="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-3 sm:px-6">
          <span>Resolve it after</span>
          <Input v-model="healthy" type="number" min="1" max="60" :class="NUMBER" aria-label="Healthy checks in a row" />
          <span>healthy checks in a row.</span>
        </li>
        <li class="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-3 sm:px-6">
          <span>When a check has no data,</span>
          <USelect v-model="draft.noData" :items="noDataItems" class="w-56" aria-label="When there is no data" />
        </li>
        <li class="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-3 sm:px-6">
          <span>Remind every</span>
          <Input v-model="renotify" type="number" min="0" max="10080" :class="NUMBER" aria-label="Reminder interval in minutes" />
          <span>minutes while it stays open and unacknowledged.</span>
          <span class="ml-auto text-xs text-(--ui-text-muted)">0 disables reminders</span>
        </li>
      </ul>
    </Panel>
  </PanelStack>
</template>

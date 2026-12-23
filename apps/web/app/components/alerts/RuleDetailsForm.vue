<script setup lang="ts">
import DestinationPicker from "~/components/alerts/DestinationPicker.vue";
import { Input } from "~/components/ui/input";
import type { Destination, RuleDraft } from "~/utils/alerts-types";
import { SettingsIcon } from "~/utils/icons";

// What a rule is called, how loud its incidents are, whether it runs, and who hears about it.
const draft = defineModel<RuleDraft>({ required: true });
defineProps<{ destinations: Destination[] | null }>();

const SEVERITIES = [
  { value: "warning", label: "Warning", dot: "bg-(--ui-warning)" },
  { value: "critical", label: "Critical", dot: "bg-(--ui-error)" },
] as const;
</script>

<template>
  <Panel title="Details" :icon="SettingsIcon">
    <div class="grid max-w-2xl gap-5 sm:grid-cols-2">
      <div class="flex flex-col gap-1.5 sm:col-span-2">
        <label class="text-xs font-medium text-(--ui-text-muted)" for="rule-name">Name</label>
        <Input id="rule-name" v-model="draft.name" maxlength="120" placeholder="Checkout errors" />
      </div>

      <div class="flex flex-col gap-1.5">
        <span class="text-xs font-medium text-(--ui-text-muted)">Severity</span>
        <div class="inline-flex w-fit rounded-md p-0.5 shadow-hairline" role="radiogroup" aria-label="Severity">
          <button
            v-for="severity in SEVERITIES"
            :key="severity.value"
            type="button"
            role="radio"
            :aria-checked="draft.severity === severity.value"
            class="inline-flex h-7 items-center gap-1.5 rounded px-3 text-sm transition-colors"
            :class="draft.severity === severity.value ? 'bg-(--ui-bg-elevated) text-(--ui-text-highlighted)' : 'text-(--ui-text-muted) hover:text-(--ui-text)'"
            @click="draft.severity = severity.value"
          >
            <span class="size-1.5 rounded-full" :class="severity.dot" />{{ severity.label }}
          </button>
        </div>
      </div>

      <div class="flex flex-col gap-1.5">
        <span class="text-xs font-medium text-(--ui-text-muted)">Status</span>
        <label class="flex h-8 items-center gap-2 text-sm text-(--ui-text-highlighted)">
          <USwitch v-model="draft.enabled" size="sm" />
          {{ draft.enabled ? "Enabled" : "Disabled" }}
          <span v-if="!draft.enabled" class="text-xs text-(--ui-text-muted)">Not checked, opens no incidents</span>
        </label>
      </div>

      <div class="flex flex-col gap-1.5 sm:col-span-2">
        <span class="text-xs font-medium text-(--ui-text-muted)">Notify</span>
        <DestinationPicker v-model="draft.destinationIds" :destinations="destinations" />
        <p class="text-xs text-(--ui-text-muted)">Opened, reminded and resolved incidents go here.</p>
      </div>
    </div>
  </Panel>
</template>

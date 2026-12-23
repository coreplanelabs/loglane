<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuFilter, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { Icon } from "~/components/ui/icon";
import { CheckIcon, InfoIcon, RefreshCwIcon } from "~/utils/icons";
import { watchDebounced } from "@vueuse/core";
import { useTelemetryBuilderContext } from "~/composables/telemetry/telemetryContext";
import { useTelemetryLookup } from "~/composables/telemetry/useTelemetryLookup";
import { PICKER_ITEM } from "~/utils/telemetry/labels";
import type { ValueType } from "~/utils/telemetry/query";

// One value, or for IN and NOT IN a comma-separated list the menu ticks values in and out of.
const props = defineProps<{ keyName: string; type: ValueType; multiple?: boolean }>();
const model = defineModel<string | undefined>();

const { query } = useTelemetryBuilderContext();
const { values } = useTelemetryLookup();

const open = ref(false);
const term = ref("");
const items = ref<string[]>([]);
const loading = ref(false);
const failed = ref(false);
let sequence = 0;

async function load() {
  if (!props.keyName) return;
  const run = ++sequence;
  loading.value = true;
  failed.value = false;
  try {
    const result = await values(query.value, props.keyName, props.type, props.type === "string" ? term.value : undefined);
    if (run === sequence) items.value = [...new Set(result.map((item) => String(item.value)))];
  } catch {
    if (run === sequence) {
      items.value = [];
      failed.value = true;
    }
  } finally {
    if (run === sequence) loading.value = false;
  }
}

watch(open, (isOpen) => {
  if (isOpen) void load();
  else term.value = "";
});
watchDebounced(
  term,
  () => {
    if (open.value) void load();
  },
  { debounce: 250 },
);

const picked = computed(() =>
  (model.value ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const shown = computed(() => {
  const needle = term.value.trim().toLowerCase();
  return items.value.filter((value) => value.toLowerCase().includes(needle));
});
const typed = computed(() => {
  const value = term.value.trim();
  return value && !items.value.includes(value) ? value : null;
});

function toggle(value: string, event: Event) {
  event.preventDefault();
  const next = picked.value.includes(value) ? picked.value.filter((entry) => entry !== value) : [...picked.value, value];
  model.value = next.join(",");
}

const BOX = "flex size-3.5 shrink-0 items-center justify-center rounded-[3px] ring-1 ring-inset";

function boxClass(checked: boolean) {
  return [BOX, checked ? "bg-primary text-(--ui-text-inverted) ring-primary" : "ring-(--ui-border-accented) group-data-highlighted/value:ring-primary"];
}

function choose(value: string) {
  model.value = value;
}
</script>

<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child>
      <slot />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="w-80 max-w-[calc(100vw-1rem)]">
      <p class="mb-1 flex items-center gap-1.5 border-b border-(--ui-border) px-1.5 pt-0.5 pb-1.5 text-xs text-(--ui-text-muted)">
        <Icon :icon="InfoIcon" class="size-3.5 shrink-0" />Enter a value or select one from the list below.
      </p>
      <DropdownMenuFilter v-model="term" placeholder="Search…" />
      <template v-if="typed">
        <p class="px-1.5 pt-1 text-xs text-(--ui-text-muted)">New value</p>
        <DropdownMenuCheckboxItem v-if="multiple" :model-value="picked.includes(typed)" :text-value="typed" :class="[PICKER_ITEM, 'group/value']" @select="toggle(typed!, $event)">
          <span :class="boxClass(picked.includes(typed))"><Icon v-if="picked.includes(typed)" :icon="CheckIcon" class="size-3" /></span>
          <span class="min-w-0 truncate">Use “{{ typed }}”</span>
          <template #indicator-icon><span /></template>
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem v-else :text-value="typed" :class="PICKER_ITEM" @select="choose(typed!)">
          <span class="min-w-0 truncate">Use “{{ typed }}”</span>
        </DropdownMenuItem>
      </template>
      <div class="flex items-center justify-between gap-2 py-1 pl-1.5">
        <span class="text-xs text-(--ui-text-muted)">Ingested values over the selected time range</span>
        <Button variant="ghost" size="xs" :disabled="loading" @click="load">
          <Icon :icon="RefreshCwIcon" :class="{ 'animate-spin': loading }" />Refresh
        </Button>
      </div>
      <template v-if="multiple">
        <DropdownMenuCheckboxItem
          v-for="value in shown"
          :key="value"
          :model-value="picked.includes(value)"
          :text-value="value"
          :class="[PICKER_ITEM, 'group/value']"
          @select="toggle(value, $event)"
        >
          <span :class="boxClass(picked.includes(value))"><Icon v-if="picked.includes(value)" :icon="CheckIcon" class="size-3" /></span>
          <span class="min-w-0 truncate">{{ value }}</span>
          <template #indicator-icon><span /></template>
        </DropdownMenuCheckboxItem>
      </template>
      <template v-else>
        <DropdownMenuItem v-for="value in shown" :key="value" :text-value="value" :class="PICKER_ITEM" @select="choose(value)">
          <span class="min-w-0 truncate" :class="{ 'text-(--ui-text-highlighted)': picked.includes(value) }">{{ value }}</span>
        </DropdownMenuItem>
      </template>
      <p v-if="!loading && shown.length === 0 && !typed" class="p-2.5 text-center text-[13px] text-(--ui-text-muted)">
        {{ failed ? "Loglane could not read the values. Select Refresh to try again." : "Loglane received no values for this key in the selected time range." }}
      </p>
      <p class="mt-1 border-t border-(--ui-border) px-1.5 pt-2 pb-1 text-xs text-(--ui-text-dimmed)">Loglane shows the 100 most frequent values. Search to find others.</p>
    </DropdownMenuContent>
  </DropdownMenu>
</template>

<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuFilter, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { Icon } from "~/components/ui/icon";
import { InfoIcon, RefreshCwIcon, SquareSlashIcon } from "~/utils/icons";
import { watchDebounced } from "@vueuse/core";
import KeyTypeMark from "./KeyTypeMark.vue";
import { useTelemetryBuilderContext } from "~/composables/telemetry/telemetryContext";
import { useTelemetryLookup } from "~/composables/telemetry/useTelemetryLookup";
import { PICKER_ITEM, PICKER_ITEM_CURRENT } from "~/utils/telemetry/labels";
import type { ValueType } from "~/utils/telemetry/query";
import type { TelemetryKeyItem } from "~/utils/telemetry/results";

const props = withDefaults(defineProps<{ numeric?: boolean; align?: "start" | "end"; current?: string }>(), { numeric: false, align: "start", current: undefined });
const emit = defineEmits<{ pick: [key: { key: string; type: ValueType }] }>();

const { query } = useTelemetryBuilderContext();
const { keys } = useTelemetryLookup();

const open = ref(false);
const term = ref("");
const items = ref<TelemetryKeyItem[]>([]);
const loading = ref(false);
const failed = ref(false);
let sequence = 0;

async function load() {
  const run = ++sequence;
  loading.value = true;
  failed.value = false;
  try {
    const result = await keys(query.value, term.value);
    if (run === sequence) items.value = result;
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

const shown = computed(() => {
  const needle = term.value.trim().toLowerCase();
  return items.value.filter((item) => (!props.numeric || item.type === "number") && item.key.toLowerCase().includes(needle));
});
const typed = computed(() => {
  const value = term.value.trim();
  return value && !items.value.some((item) => item.key === value) ? value : null;
});
</script>

<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child>
      <slot />
    </DropdownMenuTrigger>
    <DropdownMenuContent :align="align" class="max-h-[28rem] w-80 max-w-[calc(100vw-1rem)]">
      <p class="mx-1.5 flex items-center gap-1.5 border-b border-(--ui-border) pt-1 pb-2 text-xs text-(--ui-text-muted)">
        <Icon :icon="InfoIcon" class="size-3.5 shrink-0" />
        <span>Keys that start with <span class="text-(--ui-text-highlighted)">$metadata</span> read faster.</span>
      </p>
      <DropdownMenuFilter v-model="term" placeholder="Search keys…" class="mx-0 mt-2 w-full rounded-md bg-(--ui-bg-elevated) px-2 shadow-none" />
      <div class="flex items-center justify-between gap-2 py-1 pl-1.5">
        <span class="text-xs text-(--ui-text-muted)">Ingested keys over the selected time range</span>
        <UTooltip text="Read the keys again">
          <Button variant="ghost" size="xs" :disabled="loading" @click="load">
            <Icon :icon="RefreshCwIcon" :class="{ 'animate-spin': loading }" />Refresh
          </Button>
        </UTooltip>
      </div>
      <DropdownMenuItem
        v-for="item in shown"
        :key="`${item.type}:${item.key}`"
        :text-value="item.key"
        :class="item.key === current ? PICKER_ITEM_CURRENT : PICKER_ITEM"
        @select="emit('pick', { key: item.key, type: item.type })"
      >
        <KeyTypeMark :type="item.type" :inherit="item.key === current" />
        <span class="min-w-0 truncate text-xs">{{ item.key }}</span>
      </DropdownMenuItem>
      <div v-if="!loading && shown.length === 0" class="flex flex-col items-center gap-1 px-4 py-5 text-center">
        <Icon :icon="SquareSlashIcon" class="mb-1 size-4 text-(--ui-text-muted)" />
        <p class="text-xs font-medium text-(--ui-text-highlighted)">{{ failed ? "Loglane could not read the keys" : "No key found" }}</p>
        <p class="text-xs text-(--ui-text-muted)">{{ failed ? "Select Refresh to try again." : typed ? "Use the key you typed, or refresh." : "Refresh, or select a longer time range." }}</p>
      </div>
      <DropdownMenuItem v-if="typed" :text-value="typed" :class="PICKER_ITEM" @select="emit('pick', { key: typed!, type: numeric ? 'number' : 'string' })">
        <KeyTypeMark :type="numeric ? 'number' : 'string'" />
        <span class="min-w-0 truncate text-xs">Use “{{ typed }}”</span>
      </DropdownMenuItem>
      <p v-if="shown.length > 0" class="mx-1.5 mt-1 border-t border-(--ui-border) pt-2 pb-1 text-[11px] leading-relaxed text-(--ui-text-muted)">
        Showing {{ shown.length }} {{ shown.length === 1 ? "key" : "keys" }} from the most recent events in the time range. Search to find other keys.
      </p>
    </DropdownMenuContent>
  </DropdownMenu>
</template>

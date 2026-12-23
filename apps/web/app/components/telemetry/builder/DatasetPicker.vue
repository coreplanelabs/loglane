<script setup lang="ts">
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuFilter, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { useTelemetryBuilderContext } from "~/composables/telemetry/telemetryContext";
import { useTelemetryLookup } from "~/composables/telemetry/useTelemetryLookup";
import { formatRows } from "~/utils/telemetry/results";

const model = defineModel<string[]>({ required: true });

const { query } = useTelemetryBuilderContext();
const { values } = useTelemetryLookup();

const open = ref(false);
const term = ref("");
const datasets = ref<Array<{ name: string; count: number }>>([]);
const loading = ref(false);
const failed = ref(false);
const highlighted = ref<string | null>(null);

async function load() {
  loading.value = true;
  failed.value = false;
  try {
    const result = await values(query.value, "dataset", "string");
    const counts = new Map<string, number>();
    for (const item of result) counts.set(String(item.value), (counts.get(String(item.value)) ?? 0) + item.count);
    datasets.value = [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    datasets.value = [];
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

watch(open, (isOpen) => {
  if (isOpen) void load();
  else term.value = "";
});

// A dataset the query already names stays in the list even when nothing arrived in the window.
const listed = computed(() => {
  const known = new Map(datasets.value.map((dataset) => [dataset.name, dataset]));
  for (const name of model.value) if (!known.has(name)) known.set(name, { name, count: 0 });
  const needle = term.value.trim().toLowerCase();
  return [...known.values()].filter((dataset) => dataset.name.toLowerCase().includes(needle));
});
const detail = computed(() => listed.value.find((dataset) => dataset.name === highlighted.value) ?? listed.value[0] ?? null);

function toggle(name: string, event: Event) {
  event.preventDefault();
  model.value = model.value.includes(name) ? model.value.filter((entry) => entry !== name) : [...model.value, name];
}
</script>

<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child>
      <slot />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="w-[26rem] max-w-[calc(100vw-1rem)]">
      <DropdownMenuFilter v-model="term" placeholder="Search…" />
      <div class="flex gap-1.5">
        <div class="flex min-w-0 flex-1 flex-col">
          <p class="px-1.5 pb-1 pt-0.5 text-[11px] font-medium uppercase tracking-wide text-(--ui-text-dimmed)">Select a dataset</p>
          <DropdownMenuCheckboxItem
            v-for="dataset in listed"
            :key="dataset.name"
            :model-value="model.includes(dataset.name)"
            :text-value="dataset.name"
            @select="toggle(dataset.name, $event)"
            @pointerenter="highlighted = dataset.name"
            @focus="highlighted = dataset.name"
          >
            <span class="min-w-0 truncate">{{ dataset.name }}</span>
          </DropdownMenuCheckboxItem>
          <p v-if="!loading && listed.length === 0" class="p-2.5 text-[13px] text-(--ui-text-muted)">
            {{ failed ? "Loglane could not read the datasets." : "Loglane received no telemetry in the selected time range." }}
          </p>
        </div>
        <!-- The highlighted dataset's details, split from the list by a hairline. -->
        <div v-if="detail" class="hidden w-40 shrink-0 space-y-1 self-stretch border-l border-(--ui-border) py-1.5 pr-1.5 pl-3 sm:block">
          <p class="truncate text-[13px] font-medium text-(--ui-text-highlighted)">{{ detail.name }}</p>
          <p class="text-xs text-(--ui-text-muted)">{{ formatRows(detail.count) }} events in the selected time range.</p>
        </div>
      </div>
      <p class="mt-1 border-t border-(--ui-border) px-1.5 pt-2 pb-1 text-xs text-(--ui-text-dimmed)">With no dataset selected, the query reads all of them.</p>
    </DropdownMenuContent>
  </DropdownMenu>
</template>

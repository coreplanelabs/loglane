<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui";
import type { PatternResult } from "@loglane/telemetry/query";
import ServiceSparkline from "~/components/services/ServiceSparkline.vue";
import InlineBar from "./InlineBar.vue";
import { LIST_TABLE_UI } from "~/utils/table-rows";
import { sortHeader, type SortingState } from "~/utils/table-sort";
import { columnMax } from "~/utils/telemetry/results";

// The recurring messages of the window: each pattern, its service, how many events it matched and how that
// changed over the window. With `openable`, a click opens the pattern's events.
const props = defineProps<{ patterns: PatternResult[]; openable?: boolean }>();
const emit = defineEmits<{ open: [pattern: PatternResult] }>();

const sorting = ref<SortingState>([]);
const maxCount = computed(() => columnMax(props.patterns.map((pattern) => pattern.count)));

const columns: TableColumn<PatternResult>[] = [
  { id: "pattern", header: sortHeader("Pattern"), accessorFn: (pattern) => pattern.pattern, sortUndefined: "last" },
  { id: "service", header: sortHeader("Service"), accessorFn: (pattern) => pattern.service || undefined, sortUndefined: "last", meta: { class: { th: "w-48", td: "w-48" } } },
  { id: "count", header: sortHeader("Events"), accessorFn: (pattern) => pattern.count, sortUndefined: "last", meta: { class: { th: "w-36", td: "w-36" } } },
  { id: "trend", header: "Over the window", meta: { class: { th: "w-36 whitespace-nowrap", td: "w-36" } } },
];

// Placeholders (`<n>`, `<uuid>`, `<*>`) are drawn muted so the fixed words of the message stand out.
function parts(pattern: string): Array<{ text: string; placeholder: boolean }> {
  return pattern
    .split(/(<[^<>\s]+>)/)
    .filter((text) => text !== "")
    .map((text) => ({ text, placeholder: /^<[^<>\s]+>$/.test(text) }));
}

// The full pattern on hover, with how many templates it merges (the slideover lists them).
const title = (pattern: PatternResult) => (pattern.templates.length > 1 ? `${pattern.pattern}\nMerges ${pattern.templates.length} templates` : pattern.pattern);

const values = (pattern: PatternResult) => pattern.series.map((point) => point.data[0]?.value ?? 0);

function select(_event: Event, row: { original: PatternResult }) {
  if (props.openable) emit("open", row.original);
}
</script>

<template>
  <UTable
    v-model:sorting="sorting"
    :data="patterns"
    :columns="columns"
    :ui="{ ...LIST_TABLE_UI, root: 'relative overflow-auto border-b border-(--ui-border)', tr: openable ? 'cursor-pointer' : '' }"
    @select="select"
  >
    <template #pattern-cell="{ row }">
      <span class="flex min-w-0 items-center gap-2.5">
        <span class="h-4 w-0.5 shrink-0 rounded-full" :class="row.original.field === 'errorTemplate' ? 'bg-(--ui-error)' : 'bg-(--ui-success)'" />
        <span class="block max-w-[56rem] min-w-0 truncate font-mono text-sm text-(--ui-text-highlighted)" :title="title(row.original)">
          <span v-for="(part, index) in parts(row.original.pattern)" :key="index" :class="part.placeholder && 'text-(--ui-text-dimmed)'">{{ part.text }}</span>
        </span>
      </span>
    </template>
    <template #service-cell="{ row }">
      <span class="block max-w-48 truncate text-(--ui-text-muted)">{{ row.original.service || "No service" }}</span>
    </template>
    <template #count-cell="{ row }">
      <InlineBar :text="row.original.count.toLocaleString()" :value="row.original.count" :max="maxCount" />
    </template>
    <template #trend-cell="{ row }">
      <ServiceSparkline
        :values="values(row.original)"
        :color="row.original.field === 'errorTemplate' ? 'var(--ui-error)' : 'var(--ui-success)'"
        :label="`Events matching ${row.original.pattern} over the window`"
      />
    </template>
  </UTable>
</template>

<script setup lang="ts">
import type { TableColumn } from "@nuxt/ui";
import Timestamp from "~/components/Timestamp.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useAlertsApi } from "~/composables/api/alerts";
import { getApiError } from "~/utils/api-types";
import { type AlertPreview, COMPARATOR_SYMBOLS, formatValue, type RuleDraft } from "~/utils/alerts-types";
import { BellIcon } from "~/utils/icons";
import { LIST_TABLE_UI } from "~/utils/table-rows";
import { type SortingState, sortHeader } from "~/utils/table-sort";
import { canShowOnDashboard, type ExplorerQuery } from "~/utils/telemetry/query";

// One check of a rule run now, over its window: each group's value against the threshold. Nothing is
// saved or sent. `autorun` runs it as soon as it shows, as the last step of a new rule does.
const props = defineProps<{ draft: RuleDraft; query: ExplorerQuery; autorun?: boolean }>();

const api = useAlertsApi();
const preview = ref<AlertPreview | null>(null);
const error = ref<string | null>(null);
const running = ref(false);
const ready = computed(() => canShowOnDashboard(props.query));

async function run() {
  if (!ready.value) return;
  running.value = true;
  error.value = null;
  try {
    preview.value = await api.rules.preview({
      query: JSON.parse(JSON.stringify(props.query)),
      comparator: props.draft.comparator,
      threshold: Number.isFinite(props.draft.threshold) ? props.draft.threshold : 0,
      windowMinutes: props.draft.windowMinutes,
      noData: props.draft.noData,
    });
  } catch (failure) {
    error.value = getApiError("Loglane could not run the query.", failure).message;
  } finally {
    running.value = false;
  }
}
onMounted(() => {
  if (props.autorun) void run();
});
defineExpose({ run });

const breached = computed(() => preview.value?.groups.filter((group) => group.status === "breached").length ?? 0);

type PreviewGroup = AlertPreview["groups"][number];
const RESULT_CLASS = { breached: "text-(--ui-error)", healthy: "text-(--ui-success)", skipped: "text-(--ui-text-muted)" } as const;
// Sorting by result puts breaching groups first (highest first), then OK, then skipped.
const RESULT_RANK = { breached: 2, healthy: 1, skipped: 0 } as const;
const sorting = ref<SortingState>([]);
const columns = computed<TableColumn<PreviewGroup>[]>(() => [
  {
    id: "group",
    header: sortHeader("Group"),
    accessorFn: (row) => row.groupLabel ?? "All events",
    cell: ({ row }) => h("span", { class: "font-mono text-xs" }, row.original.groupLabel ?? "All events"),
  },
  {
    id: "value",
    header: sortHeader(preview.value?.calculation ?? "Value", "right"),
    accessorFn: (row) => (row.value !== null && Number.isFinite(row.value) ? row.value : undefined),
    sortUndefined: "last",
    meta: { class: { th: "text-right", td: "text-right" } },
    cell: ({ row }) => h("span", { class: "font-mono tabular-nums" }, formatValue(row.original.value)),
  },
  {
    id: "result",
    header: sortHeader(`Against ${COMPARATOR_SYMBOLS[props.draft.comparator]} ${formatValue(props.draft.threshold)}`),
    accessorFn: (row) => RESULT_RANK[row.status],
    cell: ({ row }) =>
      h(
        "span",
        { class: ["text-xs", RESULT_CLASS[row.original.status]] },
        `${row.original.status === "breached" ? "Breaching" : row.original.status === "healthy" ? "OK" : "Skipped"} · ${row.original.reason}`,
      ),
  },
]);
</script>

<template>
  <Panel title="Preview" :icon="BellIcon" flush>
    <template #actions>
      <Button variant="secondary" size="xs" :loading="running" :disabled="!ready" @click="run"><Icon icon="i-lucide-play" />{{ preview ? "Run again" : "Check now" }}</Button>
    </template>
    <p v-if="error" class="bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">{{ error }}</p>
    <p v-else-if="!preview" class="px-3 py-3 text-sm text-(--ui-text-muted) sm:px-6">
      {{ running ? "Checking…" : "Runs the query over the window now and compares each value with the threshold. Nothing is saved or sent." }}
    </p>
    <template v-else>
      <p class="px-3 py-2.5 text-xs text-(--ui-text-muted) sm:px-6" :class="{ 'border-b border-(--ui-border)': preview.groups.length }">
        <Timestamp :date="preview.from" format="absolute" /> to <Timestamp :date="preview.to" format="absolute" /> ·
        <template v-if="breached"><span class="font-mono tabular-nums">{{ breached }}</span> of <span class="font-mono tabular-nums">{{ preview.groups.length }}</span> breaching</template>
        <template v-else>Nothing breaching</template>
        <template v-if="preview.truncated"> · Only the first 50 groups are checked</template>
      </p>
      <UTable
        v-if="preview.groups.length"
        :data="preview.groups"
        v-model:sorting="sorting"
        :columns="columns"
        :get-row-id="(group: PreviewGroup) => group.groupKey"
        :ui="{ ...LIST_TABLE_UI, root: 'relative overflow-auto' }"
      />
      <p v-else class="px-3 py-3 text-sm text-(--ui-text-muted) sm:px-6">No groups had data in the window.</p>
    </template>
  </Panel>
</template>

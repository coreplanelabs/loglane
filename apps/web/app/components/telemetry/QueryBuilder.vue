<script setup lang="ts">
import { Button } from "~/components/ui/button";
import BuilderDatasets from "./builder/BuilderDatasets.vue";
import BuilderFilters from "./builder/BuilderFilters.vue";
import BuilderGroupBy from "./builder/BuilderGroupBy.vue";
import BuilderOrderBy from "./builder/BuilderOrderBy.vue";
import BuilderSearch from "./builder/BuilderSearch.vue";
import BuilderVisualize from "./builder/BuilderVisualize.vue";
import { telemetryBuilderContextKey } from "~/composables/telemetry/telemetryContext";
import type { ExplorerQuery } from "~/utils/telemetry/query";

// `readOnly`: a snapshot's query, to read and not change. Its sections stay foldable; their cards are inert
// (nothing opens, nothing is fetched) and lose their Add and remove buttons; there is nothing to run.
// `secondaryRun` draws Run query as a secondary button, for a window whose own primary action is elsewhere
// (the widget editor's Add widget).
const props = defineProps<{ running?: boolean; readOnly?: boolean; secondaryRun?: boolean }>();
const query = defineModel<ExplorerQuery>({ required: true });
const emit = defineEmits<{ run: [] }>();

provide(telemetryBuilderContextKey, { query, readonly: props.readOnly });

defineShortcuts({
  meta_enter: { usingInput: true, handler: () => !props.readOnly && emit("run") },
});
</script>

<template>
  <aside class="flex min-h-0 flex-col overflow-hidden" aria-label="Query builder">
    <div class="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-(--ui-border) pr-1.5 pl-3 sm:pl-6 lg:pl-3.5">
      <!-- A page can put its own control in place of the title (Explorer: quick open for saved queries). -->
      <slot name="title">
        <h2 class="mr-auto text-xs font-medium text-(--ui-text-muted)">{{ readOnly ? "Query" : "Query builder" }}</h2>
      </slot>
      <slot name="actions" />
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div :class="readOnly && 'builder-readonly'">
        <BuilderDatasets v-model="query" />
        <BuilderVisualize v-model="query" />
        <BuilderFilters v-model="query" />
        <BuilderSearch v-model="query" />
        <BuilderGroupBy v-model="query" />
        <BuilderOrderBy v-model="query" />
      </div>
    </div>
    <div v-if="!readOnly" class="shrink-0 border-t border-(--ui-border) p-3">
      <Button :variant="secondaryRun ? 'secondary' : 'default'" class="w-full justify-center" :loading="running" @click="emit('run')">Run query</Button>
    </div>
  </aside>
</template>

<style scoped>
/* Read-only: a card's controls neither open nor take focus, and its remove buttons go. */
.builder-readonly :deep(section > div + div) {
  pointer-events: none;
}
.builder-readonly :deep([aria-label^="Remove"]) {
  display: none;
}
</style>

<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { RefreshCwIcon, SentIcon } from "~/utils/icons";
import type { ApiError } from "~/utils/api-types";

// Stands in for a view's results while the first answer loads, when the query matches nothing, or when it
// could not run. The loading state is shaped like the results (a chart over table rows) so nothing jumps.
// `standalone` (the widget editor, an alert rule) has no Send data flow to offer. `view` names the tab, for
// the one whose emptiness needs its own explanation (Patterns).
defineProps<{ kind: "loading" | "empty" | "error"; error?: ApiError | null; standalone?: boolean; view?: string }>();
defineEmits<{ retry: []; sendData: [] }>();
</script>

<template>
  <div v-if="kind === 'loading'" class="flex flex-col" aria-busy="true">
    <div class="flex flex-col gap-3 border-b border-(--ui-border) px-3 py-4 sm:px-6">
      <USkeleton class="h-4 w-40" />
      <USkeleton class="h-52 w-full" />
    </div>
    <div class="flex h-11 items-center border-b border-(--ui-border) bg-(--ui-bg-header) px-3 sm:px-6"><USkeleton class="h-3.5 w-48" /></div>
    <div v-for="n in 6" :key="n" class="flex h-11 items-center gap-6 border-b border-(--ui-border) px-3 sm:px-6">
      <USkeleton class="h-3.5 w-36" />
      <USkeleton class="h-3.5 flex-1" />
      <USkeleton class="h-3.5 w-16" />
    </div>
  </div>
  <div v-else class="flex min-h-80 flex-col items-center justify-center gap-3 px-6 text-center">
    <template v-if="kind === 'empty' && view === 'patterns'">
      <p class="text-sm font-medium text-(--ui-text-highlighted)">No patterns in this range</p>
      <p class="max-w-sm text-sm text-(--ui-text-muted)">Select a longer time range or remove a filter.</p>
      <Button v-if="!standalone" variant="secondary" size="sm" @click="$emit('sendData')"><Icon :icon="SentIcon" />Send data</Button>
    </template>
    <template v-else-if="kind === 'empty'">
      <p class="text-sm font-medium text-(--ui-text-highlighted)">No telemetry matches this query</p>
      <p class="max-w-sm text-sm text-(--ui-text-muted)">Select a longer time range or remove a filter.</p>
      <Button v-if="!standalone" variant="secondary" size="sm" @click="$emit('sendData')"><Icon :icon="SentIcon" />Send data</Button>
    </template>
    <template v-else>
      <p class="text-sm font-medium text-(--ui-text-highlighted)">Loglane could not run this query</p>
      <p class="max-w-md text-sm text-(--ui-text-muted)">{{ error?.message ?? "Run the query again." }}</p>
      <Button variant="secondary" size="sm" @click="$emit('retry')"><Icon :icon="RefreshCwIcon" />Run again</Button>
    </template>
  </div>
</template>

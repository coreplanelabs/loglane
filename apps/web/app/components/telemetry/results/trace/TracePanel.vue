<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import TraceBody from "./TraceBody.vue";
import TraceToolbar from "./TraceToolbar.vue";
import { useResolvedTrace } from "~/composables/telemetry/useResolvedTrace";
import { Clock01Icon, Layers01Icon, Timer02Icon } from "~/utils/icons";
import { formatDuration, type TelemetryTrace } from "~/utils/telemetry/results";

// One trace's spans, as a diagram or a timeline. `embedded` is for a panel whose own header already names
// the trace and offers Share and Open (the traces slide-over's PanelHeader): only the view switch and
// refresh stay here. Without it (a row expanded in the traces table) the trace carries its own header.
// `resolved` is for the trace panel opened from a bare id: it looked the trace up already, so only the spans
// are read here, and Refresh asks it (`refresh`) to read the summary again. `open` is the row's Open button.
const props = defineProps<{ trace: TelemetryTrace; embedded?: boolean; resolved?: boolean }>();
const emit = defineEmits<{ refresh: []; open: [] }>();

const { trace: resolved, events, loading, failed, truncated, refresh: refreshTrace } = useResolvedTrace(toRef(props, "trace"), { resolved: () => props.resolved });
function refresh() {
  if (props.resolved) emit("refresh");
  void refreshTrace();
}
const shown = computed(() => resolved.value ?? props.trace);
const view = ref<"timeline" | "diagram">("diagram");
const panel = ref<HTMLElement | null>(null);
</script>

<template>
  <!-- Embedded in the slide-over the trace runs edge to edge: the toolbar is a bordered row, the body fills the rest. -->
  <div ref="panel" class="flex flex-col" :class="embedded ? 'h-full min-h-0' : 'gap-4 px-1 py-2'" @click.stop>
    <div v-if="embedded" class="flex shrink-0 justify-end border-b border-(--ui-border) px-3 py-2 sm:px-6">
      <TraceToolbar v-model:view="view" :trace="shown" :events="events" :loading="loading" :capture="() => panel" compact @refresh="refresh" />
    </div>
    <div v-else class="flex flex-wrap items-start justify-between gap-3 px-2">
      <div class="flex min-w-0 gap-3">
        <span class="mt-0.5 h-4 w-0.5 shrink-0 rounded-full" :class="shown.errors.length ? 'bg-(--ui-error)' : 'bg-(--ui-success)'" />
        <div class="min-w-0">
          <p class="truncate text-sm font-medium text-(--ui-text-highlighted)">{{ shown.service.join(", ") || "Trace" }}</p>
          <p class="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-(--ui-text-muted)">
            <MetaItem :icon="Clock01Icon"><Timestamp :date="shown.traceStartMs" with-zone /></MetaItem>
            <MetaItem :icon="Layers01Icon"><span class="font-mono tabular-nums">{{ shown.spans }}</span> {{ shown.spans === 1 ? "span" : "spans" }}</MetaItem>
            <MetaItem :icon="Timer02Icon" mono><Quantity :text="formatDuration(shown.traceDurationMs)" /></MetaItem>
          </p>
        </div>
      </div>
      <TraceToolbar v-model:view="view" :trace="shown" :events="events" :loading="loading" :capture="() => panel" show-open @refresh="refresh" @open="emit('open')" />
    </div>
    <div :class="embedded && (view === 'diagram' ? 'min-h-0 flex-1' : 'min-h-0 flex-1 overflow-auto px-1 py-2')">
      <TraceBody :events="events" :loading="loading" :failed="failed" :truncated="truncated" :view="view" :fill="embedded" @retry="refresh" />
    </div>
  </div>
</template>

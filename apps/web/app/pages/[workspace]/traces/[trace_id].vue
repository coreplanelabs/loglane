<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import StatusText from "~/components/StatusText.vue";
import TraceBody from "~/components/telemetry/results/trace/TraceBody.vue";
import TraceSkeleton from "~/components/telemetry/results/trace/TraceSkeleton.vue";
import TraceToolbar from "~/components/telemetry/results/trace/TraceToolbar.vue";
import { useBreadcrumbLabel } from "~/composables/useBreadcrumbs";
import { useTraceSpans } from "~/composables/telemetry/useTraceSpans";
import { useTraceSummary } from "~/composables/telemetry/useTraceSummary";
import { CircleCheckIcon, CircleXIcon, Clock01Icon, HashIcon, Layers01Icon, SearchIcon, ServerIcon, Timer02Icon } from "~/utils/icons";
import { STATUS_TONE, type StatusMeta } from "~/utils/status-text";
import { MAX_QUERY_DAYS } from "~/utils/telemetry/query";
import { formatDuration, traceEntry } from "~/utils/telemetry/results";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });

const route = useRoute();
const traceId = computed(() => String(route.params.trace_id ?? ""));
const at = computed(() => {
  const value = Number(route.query.at);
  return Number.isFinite(value) && value > 0 ? value : null;
});

const { trace, loading: summaryLoading, failed: summaryFailed, reload: reloadSummary } = useTraceSummary(traceId, at);
const spanTarget = computed(() => trace.value ?? { traceId: "", traceStartMs: 0, traceEndMs: 0 });
const { events, loading, failed, truncated, reload } = useTraceSpans(spanTarget);

const view = ref<"timeline" | "diagram">("diagram");
const body = ref<HTMLElement | null>(null);

const title = computed(() => (trace.value ? trace.value.rootSpanName || traceEntry(trace.value) : "Trace"));
// Explorer › POST /api/checkout: the trace is named by its root span once the summary is in.
useBreadcrumbLabel(() => (trace.value ? title.value : null));

const status = computed<StatusMeta>(() => {
  const errors = trace.value?.errors ?? [];
  return errors.length
    ? { label: errors.length === 1 ? "1 error" : `${errors.length} errors`, hint: errors[0] ?? "", icon: CircleXIcon, class: STATUS_TONE.error }
    : { label: "No errors", hint: "No span in this trace recorded an error.", icon: CircleCheckIcon, class: STATUS_TONE.success };
});

// The spans are read over the summary's bounds, so they wait for the new summary. When its bounds
// move, the span watcher reads them; when they stay, nothing else would.
async function refresh() {
  const before = trace.value;
  await reloadSummary();
  const after = trace.value;
  if (before && after && before.traceStartMs === after.traceStartMs && before.traceEndMs === after.traceEndMs) await reload();
}

useSeoMeta({ title: () => (trace.value ? `${title.value} · Trace · Loglane` : "Trace · Loglane"), robots: "noindex, nofollow" });
</script>

<template>
  <div v-if="!trace && summaryLoading" class="flex flex-1 flex-col pt-5">
    <TraceSkeleton header :rows="10" />
  </div>
  <div v-else-if="!trace" class="flex flex-1 items-center justify-center px-6 pb-24">
    <div class="w-full max-w-md space-y-1.5">
      <Icon :icon="SearchIcon" class="mb-4 size-10 text-(--ui-text-dimmed)" />
      <h1 class="text-[26px] leading-tight font-medium tracking-tight">{{ summaryFailed ? "The trace did not load" : "Loglane cannot find this trace" }}</h1>
      <p class="text-sm text-(--ui-text-muted)">
        {{
          summaryFailed
            ? "Try again in a moment."
            : at
              ? "No span with this trace id arrived around the time in the link. A new trace shows here a few minutes after it arrives."
              : `No span with this trace id arrived in the last ${MAX_QUERY_DAYS} days.`
        }}
      </p>
      <div class="flex items-center gap-2.5 pt-4">
        <Button variant="ghost" size="lg" as-child><NuxtLink :to="wp('/traces')">Open traces</NuxtLink></Button>
        <Button size="lg" @click="reloadSummary">Try again</Button>
      </div>
    </div>
  </div>
  <div v-else class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader :title="title" bordered>
      <template #meta>
        <StatusText :meta="status" size="sm" />
        <MetaItem :icon="Clock01Icon"><Timestamp :date="trace.traceStartMs" with-zone /></MetaItem>
        <MetaItem :icon="Layers01Icon"><span class="font-mono tabular-nums">{{ trace.spans }}</span> {{ trace.spans === 1 ? "span" : "spans" }}</MetaItem>
        <MetaItem :icon="Timer02Icon" mono><Quantity :text="formatDuration(trace.traceDurationMs)" /></MetaItem>
        <MetaItem v-if="trace.service.length" :icon="ServerIcon">{{ trace.service.join(", ") }}</MetaItem>
        <MetaItem :icon="HashIcon" mono>{{ trace.traceId }}</MetaItem>
      </template>
      <template #actions>
        <TraceToolbar v-model:view="view" :trace="trace" :events="events" :loading="loading || summaryLoading" :capture="() => body" share-in-breadcrumb @refresh="refresh" />
      </template>
    </PageHeader>
    <!-- Full bleed: the diagram fills the page below the header. The timeline and its span panel lose their outer lines to
         the page's header and edges; the line at the window's edge runs one pixel past the box and is clipped (clip, not
         hidden, so the span panel stays sticky). -->
    <div ref="body" class="overflow-x-clip bg-(--ui-bg)" :class="view === 'diagram' && 'flex min-h-0 flex-1 flex-col'">
      <div
        class="flex flex-col"
        :class="view === 'diagram' ? 'min-h-0 flex-1' : '-mr-px gap-4 [&_[data-span-panel]]:border-t-0 [&_[data-trace-frame]]:border-t-0 [&_[data-trace-frame]]:border-l-0'"
      >
        <TraceBody :events="events" :loading="loading" :failed="failed" :truncated="truncated" :view="view" fill @retry="reload" />
      </div>
    </div>
    <p v-if="view === 'timeline'" class="px-3 py-3 text-xs text-(--ui-text-dimmed) sm:px-6">New spans show here a few minutes after Loglane receives them.</p>
  </div>
</template>

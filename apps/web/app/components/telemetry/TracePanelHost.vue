<script setup lang="ts">
import Quantity from "~/components/Quantity.vue";
import type { DropdownMenuItem } from "@nuxt/ui";
import ResizableSlideover from "~/components/ResizableSlideover.vue";
import ShareModal from "~/components/snapshots/ShareModal.vue";
import TracePanel from "~/components/telemetry/results/trace/TracePanel.vue";
import TraceSkeleton from "~/components/telemetry/results/trace/TraceSkeleton.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { provideLinkedSpan } from "~/composables/telemetry/useLinkedSpan";
import { useTraceSummary } from "~/composables/telemetry/useTraceSummary";
import { useTracePanel } from "~/composables/useTracePanel";
import { ArrowExpand01Icon, CameraIcon, ChartLineIcon, Link01Icon, Clock01Icon, Copy01Icon, Layers01Icon, SearchIcon, ServerIcon, Timer02Icon } from "~/utils/icons";
import { absoluteUrl, siblingIds, traceEventsExplore } from "~/utils/panel-links";
import { MAX_QUERY_DAYS } from "~/utils/telemetry/query";
import { formatDuration, type TelemetryTrace, traceEntry } from "~/utils/telemetry/results";
import { type TraceTarget, traceRefPath, traceTargetFromQuery, withTraceQuery } from "~/utils/trace-panel";
import { traceShareTarget } from "~/utils/share-targets";
const wp = useWorkspacePath();

// The one right-hand trace panel of the app, mounted in the app layout. Whatever opened it (a "View trace"
// link, a point on the traces scatter, a row's Open) set the trace through useTracePanel. A trace from a
// list shows at once; a bare id is looked up first, as the trace page does. The open trace sits in the
// URL (?trace=), so a reload or a copied address opens it again.
const { target, list, close, openTrace } = useTracePanel();
const route = useRoute();
const router = useRouter();
const toast = useToast();
const { copy } = useClipboard();

const open = computed({
  get: () => target.value !== null,
  set: (value: boolean) => {
    if (!value) close();
  },
});

// Only a bare id needs the lookup; a listed trace brings its summary.
const lookupId = computed(() => (target.value && !target.value.trace ? target.value.traceId : ""));
const summary = useTraceSummary(
  lookupId,
  computed(() => target.value?.at ?? null),
);
const shown = computed<TelemetryTrace | null>(() => {
  const current = target.value;
  if (!current) return null;
  if (current.trace) return current.trace;
  return summary.trace.value?.traceId === current.traceId ? summary.trace.value : null;
});
const resolving = computed(() => !!target.value && !shown.value && summary.loading.value);

provideLinkedSpan(computed(() => target.value?.spanId ?? null));

// The trace's own page, on the span the panel was opened on.
const pagePath = computed(() => {
  const current = target.value;
  return current ? wp(traceRefPath({ traceId: current.traceId, at: shown.value?.traceStartMs ?? current.at, spanId: current.spanId })) : null;
});

// Share: the trace's live link, or a snapshot of its spans. Until the trace is found, Share copies its page.
const shareOpen = ref(false);
const shareTarget = computed(() => (shown.value ? traceShareTarget(shown.value) : null));
const shareMenu = computed<DropdownMenuItem[][]>(() =>
  shareTarget.value && pagePath.value
    ? [
        [
          {
            label: "Copy link",
            icon: Link01Icon,
            onSelect: async () => {
              await copy(absoluteUrl(pagePath.value ?? "", window.location.origin));
              toast.add({ title: "Copied a link to this trace" });
            },
          },
          { label: "Create snapshot…", icon: CameraIcon, onSelect: () => (shareOpen.value = true) },
        ],
      ]
    : [],
);

// Leaving for another page closes the panel without writing it out of the URL first: that replace would
// race the navigation.
let leaving = false;
function go(to: Parameters<typeof navigateTo>[0]) {
  leaving = true;
  close();
  void navigateTo(to);
}

const menu = computed<DropdownMenuItem[][]>(() => {
  const current = target.value;
  if (!current) return [];
  const trace = shown.value;
  return [
    [
      {
        label: "Copy trace id",
        icon: Copy01Icon,
        onSelect: async () => {
          await copy(current.traceId);
          toast.add({ title: "Copied the trace id" });
        },
      },
      { label: "Open full page", icon: ArrowExpand01Icon, onSelect: () => (pagePath.value ? go(pagePath.value) : undefined) },
      {
        label: "View events in Explorer",
        icon: ChartLineIcon,
        disabled: !trace,
        onSelect: () => {
          if (trace) go(wp(traceEventsExplore({ traceId: trace.traceId, startMs: trace.traceStartMs, endMs: trace.traceEndMs })));
        },
      },
    ],
  ];
});

// Back and forward step through the traces of the list the panel was opened from.
const neighbours = computed(() => siblingIds(list.value, target.value?.traceId, (item) => item.traceId));
function step(id: string | null) {
  const next = id ? list.value.find((item) => item.traceId === id) : undefined;
  if (next) target.value = next;
}

// The URL follows the panel (replace, so Back still leaves the page, not the panel), and an address with
// ?trace= opens it: on load, or from a link followed inside the app.
const sameTrace = (a: TraceTarget | null, b: TraceTarget | null) => a?.traceId === b?.traceId && (a?.spanId ?? null) === (b?.spanId ?? null);
watch(target, (next) => {
  if (!import.meta.client) return;
  if (leaving) return;
  if (sameTrace(traceTargetFromQuery(route.query), next)) return;
  void router.replace({ query: withTraceQuery(route.query, next) });
});
watch(
  () => route.fullPath,
  (_now, before) => {
    const fromUrl = traceTargetFromQuery(route.query);
    const pathChanged = before !== undefined && before.split("?")[0] !== route.path;
    // The navigation `go` started has landed (on another page, or on this one with a new query).
    leaving = false;
    if (fromUrl) {
      if (fromUrl.traceId !== target.value?.traceId) openTrace(fromUrl, { spanId: fromUrl.spanId });
    } else if (pathChanged && target.value) close();
  },
  { immediate: true },
);
</script>

<template>
  <ResizableSlideover
    v-model:open="open"
    storage-key="trace"
    :title="shown ? traceEntry(shown) : 'Trace'"
    :default-width="960"
    :min-width="480"
    :can-previous="!!neighbours.previous"
    :can-next="!!neighbours.next"
    previous-label="Previous trace"
    next-label="Next trace"
    :share-path="pagePath"
    :share-menu="shareMenu"
    :menu="menu"
    @previous="step(neighbours.previous)"
    @next="step(neighbours.next)"
  >
    <template v-if="shown" #subtitle>
      <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <MetaItem :icon="Clock01Icon"><Timestamp :date="shown.traceStartMs" with-zone /></MetaItem>
        <MetaItem v-if="shown.service.length" :icon="ServerIcon">{{ shown.service.join(", ") }}</MetaItem>
        <MetaItem :icon="Layers01Icon"><span class="font-mono tabular-nums">{{ shown.spans }}</span> {{ shown.spans === 1 ? "span" : "spans" }}</MetaItem>
        <MetaItem :icon="Timer02Icon" mono><Quantity :text="formatDuration(shown.traceDurationMs)" /></MetaItem>
      </span>
    </template>
    <template v-else-if="resolving" #subtitle>
      <span class="flex flex-wrap items-center gap-3">
        <USkeleton class="h-4 w-32" />
        <USkeleton class="h-4 w-20" />
        <USkeleton class="h-4 w-16" />
        <USkeleton class="h-4 w-14" />
      </span>
    </template>
    <div class="flex min-h-0 flex-1 flex-col">
      <TracePanel
        v-if="shown && target"
        :key="`${target.traceId}:${target.spanId ?? ''}`"
        :trace="shown"
        :resolved="!target.trace"
        embedded
        class="flex-1"
        @refresh="summary.reload()"
      />
      <template v-else-if="resolving">
        <div class="flex shrink-0 justify-end gap-2 border-b border-(--ui-border) px-3 py-2 sm:px-6">
          <USkeleton class="h-8 w-8" />
          <USkeleton class="h-8 w-44" />
        </div>
        <div class="px-1 py-2"><TraceSkeleton :rows="10" /></div>
      </template>
      <div v-else-if="target" class="flex flex-1 items-start px-4 py-10 sm:px-5">
        <div class="w-full max-w-md space-y-1.5">
          <Icon :icon="SearchIcon" class="mb-3 size-8 text-(--ui-text-dimmed)" />
          <p class="text-base font-medium text-(--ui-text-highlighted)">{{ summary.failed.value ? "The trace did not load" : "Loglane cannot find this trace" }}</p>
          <p class="text-sm text-(--ui-text-muted)">
            {{
              summary.failed.value
                ? "Try again in a moment."
                : target.at
                  ? "No span with this trace id arrived around that time. A new trace shows here a few minutes after it arrives."
                  : `No span with this trace id arrived in the last ${MAX_QUERY_DAYS} days.`
            }}
          </p>
          <div class="pt-3">
            <Button variant="secondary" size="sm" @click="summary.reload()">Try again</Button>
          </div>
        </div>
      </div>
    </div>
  </ResizableSlideover>
  <ShareModal v-if="shareTarget && shown" v-model:open="shareOpen" :target="shareTarget" :default-title="shown.rootSpanName || traceEntry(shown)" />
</template>

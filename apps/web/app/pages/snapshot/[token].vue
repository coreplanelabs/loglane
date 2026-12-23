<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import Quantity from "~/components/Quantity.vue";
import ResizableSlideover from "~/components/ResizableSlideover.vue";
import RawDataView from "~/components/telemetry/results/RawDataView.vue";
import RequestLogs from "~/components/telemetry/results/RequestLogs.vue";
import RequestsView from "~/components/telemetry/results/RequestsView.vue";
import PatternsView from "~/components/telemetry/results/PatternsView.vue";
import PatternSlideover from "~/components/telemetry/results/PatternSlideover.vue";
import TracesView from "~/components/telemetry/results/TracesView.vue";
import TraceBody from "~/components/telemetry/results/trace/TraceBody.vue";
import VisualisationView from "~/components/telemetry/results/VisualisationView.vue";
import QueryBuilder from "~/components/telemetry/QueryBuilder.vue";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { usePublicSnapshotApi } from "~/composables/api/snapshots";
import { provideFrozenMarkers } from "~/composables/useMarkers";
import { provideFrozenTraces, provideReadOnly } from "~/composables/useReadOnly";
import {
  ArrowExpand01Icon,
  CameraIcon,
  ChartLineIcon,
  CircleCheckIcon,
  CircleXIcon,
  Clock01Icon,
  GlobeIcon,
  HierarchyIcon,
  Layers01Icon,
  LayersIcon,
  ListFilterIcon,
  ListTreeIcon,
  LockIcon,
  ScrollTextIcon,
  ServerIcon,
  ShrinkIcon,
  TextAlignLeftIcon,
  Timer02Icon,
  XIcon,
  ZapIcon,
} from "~/utils/icons";
import { VIEW_LABELS } from "~/utils/telemetry/labels";
import type { PatternResult } from "@loglane/telemetry/query";
import type { ExplorerView } from "~/utils/telemetry/query";
import { requestExplorePath } from "~/utils/share-targets";
import { workspacePath } from "~/utils/workspaces";
import { tracePagePath } from "~/utils/telemetry/trace-waterfall";
import type { PublicResultsSnapshot, PublicSnapshot } from "~/utils/snapshots-types";
import { encodeExplorerQuery } from "~/utils/telemetry/query";
import { formatDuration, formatTimestamp, invocationRows, type TelemetryTrace, traceEntry } from "~/utils/telemetry/results";

// A snapshot: what a query returned, or one trace's or request's events, frozen when someone shared it.
// No session needed for a public one; a members-only one asks to sign in. Anyone who can open it can read
// the query behind results in a read-only builder; members can also open the live thing in the app.
definePageMeta({ layout: "share" });
provideReadOnly();

const route = useRoute();
const api = usePublicSnapshotApi();
const token = computed(() => String(route.params.token));
const snapshot = ref<PublicSnapshot | null>(null);
const failed = ref<"missing" | "sign-in" | "error" | null>(null);

async function load() {
  try {
    snapshot.value = await api.get(token.value);
    failed.value = null;
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status ?? (error as { statusCode?: number }).statusCode;
    failed.value = status === 404 ? "missing" : status === 401 ? "sign-in" : "error";
  }
}
onMounted(load);

const noun = computed(() => (snapshot.value?.kind === "trace" ? "trace" : snapshot.value?.kind === "request" ? "request" : "results"));
const fallbackTitle = computed(() => (noun.value === "results" ? "Shared results" : `Shared ${noun.value}`));
// Members open the live thing: the query in Explorer, the trace's page, or the request in Explorer.
// The live pages are in the snapshot's workspace; without its slug, the app opens them in the last workspace.
const openLink = computed(() => {
  const value = snapshot.value;
  if (!value) return null;
  const inWorkspace = (path: string) => (value.workspaceSlug ? workspacePath(value.workspaceSlug, path) : path);
  if (value.kind === "results")
    return value.member && value.query ? { href: inWorkspace(`/explore?q=${encodeExplorerQuery(value.query)}`), label: "Open in Explorer", icon: ChartLineIcon } : null;
  if (!value.subject) return null;
  if (value.kind === "trace")
    return { href: inWorkspace(tracePagePath({ traceId: value.subject, traceStartMs: firstMs.value ?? value.range.from })), label: "Open trace", icon: ListTreeIcon };
  return { href: inWorkspace(requestExplorePath(value.subject, value.range)), label: "Open in Explorer", icon: ChartLineIcon };
});
useSeoMeta({ title: () => `${snapshot.value?.title ?? fallbackTitle.value} · Loglane`, robots: "noindex, nofollow", referrer: "no-referrer" });
// The query behind results, in a read-only builder beside the page. A copy, so nothing on the page changes.
const queryOpen = ref(false);
const shownQuery = ref<NonNullable<PublicResultsSnapshot["query"]> | null>(null);
watch(snapshot, (value) => (shownQuery.value = value?.kind === "results" && value.query ? structuredClone(toRaw(value.query)) : null), { immediate: true });
// Results: every tab of Explorer as it was, opening on the one the query was on when it was shared. Snapshots
// taken before the other tabs were frozen have the charts only.
const results = computed(() => (snapshot.value?.kind === "results" ? snapshot.value : null));
provideFrozenMarkers(computed(() => results.value?.markers ?? []));
const requestRows = computed(() => invocationRows({ ...(results.value?.requests ?? {}) }));
const resultTabs = computed(() => {
  const value = results.value;
  if (!value) return [];
  // A full list reads "100+": there may have been more in the window than the snapshot kept.
  const count = (n: number, full = false) => `${n.toLocaleString()}${full ? "+" : ""}`;
  const tabs: Array<{ value: ExplorerView; label: string; icon: string; count?: string }> = [{ value: "calculations", label: VIEW_LABELS.calculations, icon: ChartLineIcon }];
  if (value.requests) tabs.push({ value: "invocations", label: VIEW_LABELS.invocations, icon: ZapIcon, count: count(requestRows.value.length, value.capped?.requests) });
  if (value.traces) tabs.push({ value: "traces", label: VIEW_LABELS.traces, icon: ListTreeIcon, count: count(value.traces.length, value.capped?.traces) });
  if (value.patterns) tabs.push({ value: "patterns", label: VIEW_LABELS.patterns, icon: LayersIcon, count: count(value.patterns.length) });
  if (value.events) tabs.push({ value: "events", label: VIEW_LABELS.events, icon: ScrollTextIcon, count: count(value.events.count) });
  return tabs;
});
// A trace in the Traces tab opens beside the page, from the spans frozen with it; one that was not frozen
// whole opens live in the app for members, and not at all for anyone else.
const frozenTraces = computed(() => results.value?.traceEvents ?? {});
const frozenCount = computed(() => Object.keys(frozenTraces.value).length);
const traceOpenable = (traceId: string) => !!frozenTraces.value[traceId]?.length || !!results.value?.member;
const openedTrace = ref<{ trace: TelemetryTrace; list: TelemetryTrace[] } | null>(null);
const traceOpen = ref(false);
// A pattern opens beside the page from the events and tokens frozen with it; one that was not frozen (an
// older snapshot, or a read that failed) is read live for members, and does not open for anyone else.
const openedPattern = ref<PatternResult | null>(null);
const patternCaptures = computed(() => results.value?.patternDetails ?? []);
const patternOpenable = (pattern: PatternResult) => {
  const index = results.value?.patterns?.indexOf(pattern) ?? -1;
  return !!patternCaptures.value[index] || (!!results.value?.member && !!results.value?.query);
};
const anyPatternOpenable = computed(() => (results.value?.patterns ?? []).some(patternOpenable));
function openPattern(pattern: PatternResult) {
  if (patternOpenable(pattern)) openedPattern.value = pattern;
}
const traceView = ref<"diagram" | "timeline">("timeline");
const openedEvents = computed(() => (openedTrace.value ? [...(frozenTraces.value[openedTrace.value.trace.traceId] ?? [])].sort((x, y) => x.timestamp - y.timestamp) : []));
const openedIndex = computed(() => (openedTrace.value ? openedTrace.value.list.findIndex((item) => item.traceId === openedTrace.value?.trace.traceId) : -1));
// Previous and next step to the neighbouring traces that open here.
function neighbour(step: 1 | -1): TelemetryTrace | null {
  const opened = openedTrace.value;
  if (!opened) return null;
  for (let index = openedIndex.value + step; index >= 0 && index < opened.list.length; index += step) {
    const candidate = opened.list[index];
    if (candidate && frozenTraces.value[candidate.traceId]?.length) return candidate;
  }
  return null;
}
function openTrace(traceId: string, list: TelemetryTrace[]) {
  const trace = list.find((item) => item.traceId === traceId);
  if (!trace) return;
  if (frozenTraces.value[traceId]?.length) {
    openedTrace.value = { trace, list };
    traceOpen.value = true;
  } else if (results.value?.member) {
    const path = tracePagePath(trace);
    window.open(results.value.workspaceSlug ? workspacePath(results.value.workspaceSlug, path) : path, "_blank", "noopener");
  }
}
// "View trace" on an event (Raw data, a request's logs) opens the frozen trace here too.
const listedTraces = computed(() => [...(results.value?.traces ?? [])].sort((a, b) => b.traceStartMs - a.traceStartMs));
provideFrozenTraces({ can: (traceId) => !!frozenTraces.value[traceId]?.length, open: (traceId) => openTrace(traceId, listedTraces.value) });
function stepTrace(step: 1 | -1) {
  const next = neighbour(step);
  if (next && openedTrace.value) openedTrace.value = { trace: next, list: openedTrace.value.list };
}
const resultsTab = ref<ExplorerView>("calculations");
watch(results, (value) => {
  const opened = value?.query?.view;
  resultsTab.value = opened && resultTabs.value.some((tab) => tab.value === opened) ? opened : "calculations";
});
const signInHref = computed(() => `/login?redirect=${encodeURIComponent(route.fullPath)}`);

// Oldest first, as a request reads in Explorer (the events view returns newest first).
const events = computed(() => (snapshot.value && snapshot.value.kind !== "results" ? [...snapshot.value.events].sort((x, y) => x.timestamp - y.timestamp) : []));
const spans = computed(() => events.value.filter((event) => event.$metadata.type === "span"));
const logs = computed(() => events.value.filter((event) => event.$metadata.type !== "span"));
const startOf = (event: (typeof events.value)[number]) => event.$metadata.startTime ?? event.timestamp;
// A trace's bounds are its spans' (a log's duration field is not a span's); without spans, every event's.
const timed = computed(() => (spans.value.length ? spans.value : events.value));
const firstMs = computed(() => (timed.value.length ? Math.min(...timed.value.map(startOf)) : null));
const lastMs = computed(() => (timed.value.length ? Math.max(...timed.value.map((event) => startOf(event) + (event.$metadata.duration ?? 0))) : null));
const services = computed(() => [...new Set(events.value.map((event) => event.$metadata.service).filter((value): value is string => Boolean(value)))]);
const request = computed(() => (snapshot.value?.kind === "request" ? (invocationRows({ request: events.value })[0] ?? null) : null));
const view = ref<"diagram" | "timeline">("diagram");
// The trace across the whole window; Escape leaves it.
const fullscreen = ref(false);
onKeyStroke("Escape", () => (fullscreen.value = false));
const requestTab = ref<"logs" | "trace">("logs");
watch(snapshot, (value) => {
  if (value?.kind === "request" && !logs.value.length) requestTab.value = "trace";
});

const plural = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
type Property = { label: string; value: string; icon: string; mono?: boolean; tone?: string };
const properties = computed<Property[]>(() => {
  const value = snapshot.value;
  if (!value) return [];
  const access = {
    label: "Access",
    value: value.visibility === "members" ? "Members" : "Anyone with the link",
    icon: value.visibility === "members" ? LockIcon : GlobeIcon,
  };
  const captured = { label: value.kind === "results" ? "Results as of" : "Captured", value: `${formatTimestamp(value.capturedAt)} ${zoneLabel()}`, icon: CameraIcon };
  if (value.kind === "results")
    return [{ label: "Time range", value: `${formatTimestamp(value.range.from)} – ${formatTimestamp(value.range.to)} ${zoneLabel()}`, icon: Clock01Icon }, captured, access];
  const rows: Property[] = [];
  if (firstMs.value !== null) rows.push({ label: "Started", value: `${formatTimestamp(firstMs.value)} ${zoneLabel()}`, icon: Clock01Icon });
  const duration = value.kind === "request" ? request.value?.duration : firstMs.value !== null && lastMs.value !== null ? lastMs.value - firstMs.value : undefined;
  if (duration !== undefined) rows.push({ label: "Duration", value: formatDuration(duration), icon: Timer02Icon, mono: true });
  if (value.kind === "request" && request.value) {
    const status = request.value.statusCode !== undefined ? String(request.value.statusCode) : request.value.failed ? "Failed" : "OK";
    rows.push({ label: "Status", value: status, icon: request.value.failed ? CircleXIcon : CircleCheckIcon, tone: request.value.failed ? "text-(--ui-error)" : undefined });
  }
  if (services.value.length) rows.push({ label: services.value.length === 1 ? "Service" : "Services", value: services.value.join(", "), icon: ServerIcon });
  rows.push(
    value.kind === "trace"
      ? { label: "Spans", value: plural(spans.value.length, "span", "spans") + (logs.value.length ? `, ${plural(logs.value.length, "log", "logs")}` : ""), icon: Layers01Icon }
      : { label: "Events", value: plural(events.value.length, "event", "events"), icon: ScrollTextIcon },
  );
  return [...rows, captured, access];
});
const frozen = computed(() => ({ outliers: snapshot.value?.kind === "results" ? snapshot.value.outliers : null }));
</script>

<template>
  <div class="flex min-h-dvh flex-col bg-(--ui-bg)">
    <!-- A thin top bar: what this is on the left, what you can do on the right. -->
    <header class="sticky top-0 z-20 flex h-11 items-center justify-between gap-3 border-b border-(--ui-border) bg-(--ui-bg)/90 px-3 backdrop-blur sm:px-4">
      <div class="flex min-w-0 items-center gap-2 text-sm">
        <NuxtLink to="/" class="flex shrink-0 items-center gap-1.5 font-medium text-(--ui-text-highlighted) hover:opacity-80">
          <LoglaneMark class="size-5 sm:hidden" />
          <LoglaneLogo class="h-5 max-sm:hidden" />
        </NuxtLink>
        <span class="text-(--ui-text-dimmed)">/</span>
        <span class="truncate text-(--ui-text)">{{ snapshot?.title ?? fallbackTitle }}</span>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <Button v-if="openLink" variant="secondary" size="sm" as="a" :href="openLink.href"><Icon :icon="openLink.icon" />{{ openLink.label }}</Button>
        <Button v-else-if="failed === 'sign-in'" size="sm" as="a" :href="signInHref">Sign in</Button>
      </div>
    </header>

    <main class="mx-auto w-full max-w-[1400px] flex-1 px-4 pt-12 pb-16 sm:px-8 lg:px-12">
      <div v-if="failed" class="mx-auto mt-12 flex max-w-sm flex-col items-center gap-2 text-center">
        <Icon :icon="failed === 'sign-in' ? LockIcon : CameraIcon" class="mb-1 size-6 text-(--ui-text-dimmed)" />
        <template v-if="failed === 'sign-in'">
          <p class="text-base font-medium text-(--ui-text-highlighted)">Sign in to see this snapshot</p>
          <p class="text-sm text-(--ui-text-muted)">It is shared with members of this Loglane only.</p>
          <Button class="mt-3" size="sm" variant="secondary" as="a" :href="signInHref">Sign in</Button>
        </template>
        <template v-else>
          <p class="text-base font-medium text-(--ui-text-highlighted)">{{ failed === "missing" ? "This link does not exist or has been turned off" : "This snapshot could not be loaded" }}</p>
          <p class="text-sm text-(--ui-text-muted)">{{ failed === "missing" ? "Ask whoever shared it for a new link." : "Try again in a moment." }}</p>
        </template>
      </div>

      <div v-else-if="!snapshot" class="flex flex-col gap-4" aria-busy="true">
        <USkeleton class="h-10 w-2/3" />
        <USkeleton class="h-4 w-80" />
        <USkeleton class="mt-6 h-64 w-full" />
      </div>

      <template v-else>
        <h1 class="text-3xl font-bold tracking-tight text-balance text-(--ui-text-highlighted) sm:text-4xl">{{ snapshot.title }}</h1>
        <p v-if="snapshot.description" class="mt-3 max-w-3xl text-base whitespace-pre-wrap text-(--ui-text-muted)">{{ snapshot.description }}</p>
        <!-- Like a page's properties: what the results cover, when they were taken, who can open them. -->
        <dl class="mt-5 grid max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <template v-for="property in properties" :key="property.label">
            <dt class="flex items-center gap-2 text-(--ui-text-muted)"><Icon :icon="property.icon" class="size-4" />{{ property.label }}</dt>
            <dd :class="[property.tone ?? 'text-(--ui-text)', { 'font-mono tabular-nums': property.mono }]"><Quantity v-if="property.mono" :text="property.value" /><template v-else>{{ property.value }}</template></dd>
          </template>
        </dl>
        <Button v-if="shownQuery" variant="secondary" size="sm" class="mt-4" @click="queryOpen = true"><Icon :icon="ListFilterIcon" />View query</Button>
        <p class="mt-4 text-xs text-(--ui-text-dimmed)">
          {{ snapshot.kind === "results" ? "These results were frozen when they were shared." : `This ${noun} was frozen when it was shared.` }} {{ snapshot.kind === "results" ? "They do" : "It does" }} not change as
          new data arrives.<template v-if="snapshot.kind !== 'results' && snapshot.truncated"> It had more events than a snapshot keeps: these are the first 2,000.</template>
        </p>

        <!-- Results: Explorer's tabs, each as it was when shared. -->
        <Tabs v-if="snapshot.kind === 'results'" v-model="resultsTab" class="mt-8">
          <TabsList v-if="resultTabs.length > 1">
            <TabsTrigger v-for="tab in resultTabs" :key="tab.value" :value="tab.value">
              <Icon :icon="tab.icon" />{{ tab.label }}<span v-if="tab.count !== undefined" class="font-mono tabular-nums text-(--ui-text-muted)">{{ tab.count }}</span>
            </TabsTrigger>
          </TabsList>
          <div class="overflow-hidden rounded-xl border border-(--ui-border)" :class="resultTabs.length > 1 && 'mt-3'">
            <TabsContent value="calculations">
              <VisualisationView v-if="snapshot.calculations.length" :calculations="snapshot.calculations" :frozen="frozen" />
              <p v-else class="p-6 text-sm text-(--ui-text-muted)">This query has no calculation to chart. Its events are in the other tabs.</p>
            </TabsContent>
            <TabsContent v-if="snapshot.requests" value="invocations">
              <template v-if="requestRows.length">
                <RequestsView :rows="requestRows" />
                <p class="px-3 py-3 text-xs text-(--ui-text-muted) sm:px-6">
                  <template v-if="snapshot.capped?.requests">The latest <span class="font-mono tabular-nums">{{ requestRows.length.toLocaleString() }}</span> requests in this window, as many as a snapshot keeps. Older ones are not in it.</template>
                  <template v-else-if="snapshot.capped">Every request in this window: <span class="font-mono tabular-nums">{{ requestRows.length.toLocaleString() }}</span>.</template>
                  <template v-else>The latest <span class="font-mono tabular-nums">{{ requestRows.length.toLocaleString() }}</span> requests in this window when it was shared.</template>
                  <template v-if="snapshot.capped?.requestEvents"> A snapshot keeps at most 2,000 events across its requests, so the oldest requests may be missing some.</template>
                </p>
              </template>
              <p v-else class="p-6 text-sm text-(--ui-text-muted)">No requests matched the query in this window.</p>
            </TabsContent>
            <TabsContent v-if="snapshot.traces" value="traces">
              <template v-if="snapshot.traces.length">
                <TracesView :traces="snapshot.traces" :from="snapshot.range.from" :to="snapshot.range.to" :openable="traceOpenable" @open="openTrace" />
                <p class="px-3 py-3 text-xs text-(--ui-text-muted) sm:px-6">
                  <template v-if="snapshot.capped?.traces">The latest <span class="font-mono tabular-nums">{{ snapshot.traces.length.toLocaleString() }}</span> traces in this window, as many as a snapshot keeps. Older ones are not in it.</template>
                  <template v-else-if="snapshot.capped">Every trace in this window: <span class="font-mono tabular-nums">{{ snapshot.traces.length.toLocaleString() }}</span>.</template>
                  <template v-else>The latest <span class="font-mono tabular-nums">{{ snapshot.traces.length.toLocaleString() }}</span> traces in this window when it was shared.</template>
                  <template v-if="frozenCount === snapshot.traces.length"> Click one to open it.</template>
                  <template v-else-if="frozenCount"> <span class="font-mono tabular-nums">{{ frozenCount.toLocaleString() }}</span> of them, the newest, open here with their spans{{ snapshot.member ? "; the rest open in the app" : "" }}.</template>
                  <template v-else-if="snapshot.member"> They open in the app.</template>
                </p>
              </template>
              <p v-else class="p-6 text-sm text-(--ui-text-muted)">No traces matched the query in this window.</p>
            </TabsContent>
            <TabsContent v-if="snapshot.patterns" value="patterns">
              <PatternsView v-if="snapshot.patterns.length" :patterns="snapshot.patterns" :openable="anyPatternOpenable" @open="openPattern" />
              <p v-else class="p-6 text-sm text-(--ui-text-muted)">No message patterns in this window.</p>
            </TabsContent>
            <TabsContent v-if="snapshot.events" value="events">
              <RawDataView
                v-if="snapshot.events.events.length"
                :events="snapshot.events.events"
                :series="snapshot.events.series"
                :total="snapshot.events.count"
                :span-ms="snapshot.range.to - snapshot.range.from"
                :has-more="false"
                :loading-more="false"
              />
              <p v-else class="p-6 text-sm text-(--ui-text-muted)">No events matched the query in this window.</p>
            </TabsContent>
          </div>
        </Tabs>

        <!-- A trace: the diagram or the timeline, as on its page. Full screen takes the whole window. -->
        <section
          v-else-if="snapshot.kind === 'trace'"
          class="flex flex-col gap-3"
          :class="fullscreen ? 'fixed inset-0 z-50 bg-(--ui-bg) p-4' : 'mt-8'"
        >
          <div class="flex items-center justify-end gap-2">
            <p v-if="fullscreen" class="mr-auto truncate text-sm font-medium text-(--ui-text-highlighted)">{{ snapshot.title }}</p>
            <Tabs v-model="view">
              <TabsList>
                <TabsTrigger value="diagram"><Icon :icon="HierarchyIcon" />Diagram</TabsTrigger>
                <TabsTrigger value="timeline"><Icon :icon="TextAlignLeftIcon" />Timeline</TabsTrigger>
              </TabsList>
            </Tabs>
            <UTooltip :text="fullscreen ? 'Exit full screen' : 'Full screen'">
              <Button variant="ghost" size="icon-sm" :aria-label="fullscreen ? 'Exit full screen' : 'Full screen'" @click="fullscreen = !fullscreen">
                <Icon :icon="fullscreen ? ShrinkIcon : ArrowExpand01Icon" />
              </Button>
            </UTooltip>
          </div>
          <div
            class="overflow-auto rounded-xl border border-(--ui-border)"
            :class="[view === 'diagram' ? (fullscreen ? 'min-h-0 flex-1' : 'h-[min(720px,75vh)]') : fullscreen && 'min-h-0 flex-1', '[&_[data-trace-frame]]:border-0']"
          >
            <TraceBody :events="events" :loading="false" :failed="false" :truncated="false" :view="view" fill />
          </div>
        </section>

        <!-- A request: its logs, and its spans as a timeline. -->
        <Tabs v-else v-model="requestTab" class="mt-8">
          <TabsList>
            <TabsTrigger value="logs"><Icon :icon="ScrollTextIcon" />Logs <span class="font-mono tabular-nums text-(--ui-text-muted)">{{ logs.length }}</span></TabsTrigger>
            <TabsTrigger value="trace" :disabled="!spans.length"><Icon :icon="ListTreeIcon" />Trace <span class="font-mono tabular-nums text-(--ui-text-muted)">{{ spans.length }}</span></TabsTrigger>
          </TabsList>
          <TabsContent value="logs" class="pt-3">
            <RequestLogs v-if="logs.length" :events="logs" class="rounded-xl" />
            <p v-else class="py-4 text-sm text-(--ui-text-muted)">This request has no logs. Its spans are in the Trace tab.</p>
          </TabsContent>
          <TabsContent value="trace" class="pt-3">
            <div class="overflow-hidden rounded-xl border border-(--ui-border) [&_[data-span-panel]]:border-y-0 [&_[data-span-panel]]:border-r-0 [&_[data-span-panel]]:border-l [&_[data-trace-frame]]:border-0">
              <TraceBody :events="events" :loading="false" :failed="false" :truncated="false" view="timeline" />
            </div>
          </TabsContent>
        </Tabs>
      </template>
    </main>

    <!-- A frozen pattern, beside the page, as Explorer's pattern panel shows a live one. -->
    <PatternSlideover
      v-if="results?.patterns"
      v-model:pattern="openedPattern"
      :patterns="results.patterns"
      :captures="patternCaptures"
      :query="results.member ? results.query : null"
      :timeframe="results.range"
      :explore="results.member"
    />

    <!-- A frozen trace, beside the page, as the app's trace panel shows a live one. -->
    <ResizableSlideover
      v-model:open="traceOpen"
      storage-key="snapshot-trace"
      :title="openedTrace ? traceEntry(openedTrace.trace) : 'Trace'"
      :default-width="960"
      :can-previous="!!neighbour(-1)"
      :can-next="!!neighbour(1)"
      previous-label="Previous trace"
      next-label="Next trace"
      @previous="stepTrace(-1)"
      @next="stepTrace(1)"
    >
      <template #actions>
        <Tabs v-model="traceView">
          <TabsList>
            <TabsTrigger value="diagram"><Icon :icon="HierarchyIcon" />Diagram</TabsTrigger>
            <TabsTrigger value="timeline"><Icon :icon="TextAlignLeftIcon" />Timeline</TabsTrigger>
          </TabsList>
        </Tabs>
      </template>
      <div class="flex h-full min-h-0 flex-col [&_[data-trace-frame]]:border-0">
        <TraceBody v-if="openedTrace" :key="openedTrace.trace.traceId" :events="openedEvents" :loading="false" :failed="false" :truncated="false" :view="traceView" fill />
      </div>
    </ResizableSlideover>

    <!-- Focus stays put on opening: focusing the first control would open its tooltip, and Escape would close that, not the panel. -->
    <USlideover v-model:open="queryOpen" title="Query" :ui="{ content: 'max-w-sm' }" :content="{ onOpenAutoFocus: (event: Event) => event.preventDefault() }">
      <template #content>
        <QueryBuilder v-if="shownQuery" v-model="shownQuery" read-only class="h-full">
          <template #actions>
            <Button variant="ghost" size="icon-xs" class="text-(--ui-text-muted)" aria-label="Close the query" @click="queryOpen = false"><Icon :icon="XIcon" /></Button>
          </template>
        </QueryBuilder>
      </template>
    </USlideover>

    <!-- The mark on the left, the theme switch on the right. -->
    <footer class="border-t border-(--ui-border) py-6">
      <div class="mx-auto flex w-full max-w-[1400px] flex-wrap px-4 sm:px-8 lg:px-12 items-center justify-between gap-4">
        <NuxtLink to="/" class="flex items-center gap-2 text-[13px] text-(--ui-text-muted) hover:text-(--ui-text)"><LoglaneMark class="size-4" />Powered by Loglane</NuxtLink>
        <ThemeSwitch />
      </div>
    </footer>
  </div>
</template>

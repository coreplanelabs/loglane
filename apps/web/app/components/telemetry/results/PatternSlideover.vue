<script setup lang="ts">
import type { PatternCapture, PatternResult, PatternTokensResult, PatternTokenValue } from "@loglane/telemetry/query";
import Quantity from "~/components/Quantity.vue";
import ResizableSlideover from "~/components/ResizableSlideover.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import RawDataView from "./RawDataView.vue";
import { useApi } from "~/composables/useApi";
import { getApiError } from "~/utils/api-types";
import { siblingIds } from "~/utils/panel-links";
import { AlertCircleIcon, ArrowLeftIcon, ChartLineIcon, HashIcon, LayersIcon, ServerIcon } from "~/utils/icons";
import { withFilter } from "~/utils/telemetry/field-actions";
import { buildQueryRequest, encodeExplorerQuery, type ExplorerQuery, requestFilters } from "~/utils/telemetry/query";
import { formatDuration, type TelemetryEvent, type TelemetrySeriesPoint } from "~/utils/telemetry/results";
const wp = useWorkspacePath();

// One pattern: what each of its placeholders held, with how often, and a value's events (logs and spans) when it is
// picked. The events are read with the query the patterns came from (its datasets and filters) plus the pattern's
// own filter and the value's, over the same window. A pattern with nothing that changes, or whose values cannot be
// read, shows all its events instead. Back and forward step through the patterns as listed.
//
// A snapshot passes `captures`, what it froze of each pattern (in the order of `patterns`): a captured pattern
// shows its frozen events and tokens and queries nothing, and a token value narrows the frozen events. One
// without a capture is read live. `explore` (default true) offers the events live in Explorer.
const props = withDefaults(
  defineProps<{
    patterns: PatternResult[];
    query: ExplorerQuery | null;
    timeframe: { from: number; to: number };
    captures?: Array<PatternCapture | null>;
    explore?: boolean;
  }>(),
  { captures: undefined, explore: true },
);
const pattern = defineModel<PatternResult | null>("pattern", { required: true });

const open = computed({
  get: () => pattern.value !== null,
  set: (value: boolean) => {
    if (!value) pattern.value = null;
  },
});

const idOf = (item: PatternResult) => JSON.stringify([item.field, item.service, item.pattern]);
const neighbours = computed(() => (pattern.value ? siblingIds(props.patterns, idOf(pattern.value), idOf) : { previous: null, next: null }));
const capture = computed<PatternCapture | null>(() => {
  const value = pattern.value;
  if (!value || !props.captures) return null;
  const index = props.patterns.findIndex((item) => idOf(item) === idOf(value));
  return props.captures[index] ?? null;
});
const step = (id: string | null) => {
  const next = id ? props.patterns.find((item) => idOf(item) === id) : undefined;
  if (next) pattern.value = next;
};

// The value whose events are shown, if one was picked.
const pinned = ref<{ position: number; value: PatternTokenValue } | null>(null);
// The token whose values are listed; until one is picked, the most telling one (shownToken).
const selectedToken = ref<number | null>(null);

const baseQuery = computed<ExplorerQuery | null>(() =>
  pattern.value && props.query ? { ...withFilter(props.query, pattern.value.filter), view: "events", range: { kind: "absolute", ...props.timeframe } } : null,
);
const eventsQuery = computed<ExplorerQuery | null>(() => (baseQuery.value && pinned.value ? withFilter(baseQuery.value, pinned.value.value.filter) : baseQuery.value));
const exploreTo = computed(() => wp(eventsQuery.value ? `/explore?q=${encodeExplorerQuery(eventsQuery.value)}` : "/explore"));

const api = useApi();

// Events, page by page.
const events = shallowRef<TelemetryEvent[]>([]);
const series = shallowRef<TelemetrySeriesPoint[]>([]);
const total = ref(0);
const hasMore = ref(false);
const loading = ref(false);
const loadingMore = ref(false);
const failed = ref<string | null>(null);
let run = 0;

// Whether a frozen event matches a token value's filter (an anchored regex on its message or error).
function matches(event: TelemetryEvent, filter: PatternTokenValue["filter"]): boolean {
  const text = filter.key === "$metadata.error" ? event.$metadata.error : event.$metadata.message;
  if (typeof text !== "string") return false;
  if (filter.operation === "eq") return text === filter.value;
  try {
    return new RegExp(String(filter.value)).test(text);
  } catch {
    return false;
  }
}

// The frozen histogram's buckets, counting only the given events: the histogram of a narrowed frozen list.
function recount(buckets: TelemetrySeriesPoint[], list: TelemetryEvent[]): TelemetrySeriesPoint[] {
  const starts = buckets.map((point) => new Date(point.time).getTime());
  const counts = starts.map(() => 0);
  for (const event of list) {
    let index = starts.length - 1;
    while (index > 0 && (starts[index] ?? 0) > event.timestamp) index--;
    if (index >= 0) counts[index] = (counts[index] ?? 0) + 1;
  }
  return buckets.map((point, index) => ({ time: point.time, data: [{ value: counts[index] ?? 0, count: counts[index] ?? 0, interval: 0, sampleInterval: 1, groups: [] }] }));
}

async function load() {
  const id = ++run;
  events.value = [];
  series.value = [];
  total.value = 0;
  hasMore.value = false;
  failed.value = null;
  const frozen = capture.value;
  if (frozen) {
    const narrowed = pinned.value;
    const list = narrowed ? frozen.events.events.filter((event) => matches(event, narrowed.value.filter)) : frozen.events.events;
    events.value = list;
    series.value = narrowed ? recount(frozen.events.series, list) : frozen.events.series;
    total.value = narrowed ? list.length : frozen.events.count;
    return;
  }
  const query = eventsQuery.value;
  if (!query) {
    if (props.captures && pattern.value) failed.value = "This pattern's events were not frozen with the snapshot.";
    return;
  }
  loading.value = true;
  try {
    const result = await api.telemetry.query(buildQueryRequest(query, { now: Date.now() }));
    if (id !== run) return;
    events.value = result.events?.events ?? [];
    series.value = result.events?.series ?? [];
    total.value = result.events?.count ?? events.value.length;
    hasMore.value = result.events?.hasMore ?? false;
  } catch (cause) {
    if (id === run) failed.value = getApiError("Loglane could not load this pattern's events.", cause).message;
  } finally {
    if (id === run) loading.value = false;
  }
}

async function loadMore() {
  const last = events.value.at(-1);
  const query = eventsQuery.value;
  if (!last || !query || loadingMore.value) return;
  const id = run;
  loadingMore.value = true;
  try {
    const result = await api.telemetry.query(buildQueryRequest(query, { now: Date.now(), offset: last.$metadata.id }));
    if (id !== run) return;
    events.value = [...events.value, ...(result.events?.events ?? [])];
    hasMore.value = result.events?.hasMore ?? false;
  } catch (cause) {
    if (id === run) failed.value = getApiError("Loglane could not load more events.", cause).message;
  } finally {
    loadingMore.value = false;
  }
}

// Tokens, read when a pattern opens.
const tokens = shallowRef<PatternTokensResult | null>(null);
const tokensLoading = ref(false);
const tokensFailed = ref<string | null>(null);
let tokensRun = 0;

async function loadTokens() {
  const value = pattern.value;
  if (!value || tokens.value) return;
  if (capture.value) {
    tokensFailed.value = capture.value.tokens ? null : "This snapshot did not freeze this pattern's values.";
    tokens.value = capture.value.tokens;
    return;
  }
  if (!props.query) {
    tokensFailed.value = "This pattern's values were not frozen with the snapshot.";
    return;
  }
  const id = ++tokensRun;
  tokensLoading.value = true;
  tokensFailed.value = null;
  try {
    const filters = requestFilters(props.query.filters);
    const result = await api.telemetry.patternTokens({
      timeframe: props.timeframe,
      datasets: props.query.datasets.length ? props.query.datasets : undefined,
      filters: filters.length ? filters : undefined,
      filterCombination: filters.length ? props.query.filterCombination : undefined,
      needle: props.query.needle?.value.trim() ? props.query.needle : undefined,
      pattern: value.pattern,
      field: value.field,
    });
    if (id === tokensRun) tokens.value = result;
  } catch (cause) {
    if (id === tokensRun) tokensFailed.value = getApiError("Loglane could not break this pattern down.", cause).message;
  } finally {
    if (id === tokensRun) tokensLoading.value = false;
  }
}

watch(
  pattern,
  () => {
    pinned.value = null;
    selectedToken.value = null;
    tokens.value = null;
    tokensFailed.value = null;
    void loadTokens();
  },
  { immediate: true },
);

// Events are shown for a picked value, or for the whole pattern when there are no values to pick from.
const showEvents = computed(() => !!pinned.value || !!tokensFailed.value || (!!tokens.value && tokens.value.tokens.length === 0));
watch(
  [eventsQuery, capture, pinned, showEvents],
  () => {
    if (showEvents.value) void load();
  },
  { immediate: true },
);

// Until one is picked, the token that splits the events most usefully: the one with the fewest values above
// one (a token with a single value, or one value per event, says little), else the first.
const shownToken = computed(() => {
  const all = tokens.value?.tokens ?? [];
  const picked = all.find((token) => token.position === selectedToken.value);
  if (picked) return picked;
  const telling = all.filter((token) => token.distinct > 1 && token.distinct < (tokens.value?.matched ?? 0));
  return telling.sort((a, b) => a.distinct - b.distinct)[0] ?? all[0] ?? null;
});
const durations = computed(() => shownToken.value?.values.some((value) => value.p90DurationMs !== null) ?? false);

function pin(position: number, value: PatternTokenValue) {
  pinned.value = { position, value };
}

// The pattern's words, with each placeholder numbered as a token: a token is a button that lists its values.
const parts = computed(() => {
  let position = 0;
  return (pattern.value?.pattern ?? "")
    .split(/(<[^<>\s]+>)/)
    .filter((text) => text !== "")
    .map((text) => (/^<[^<>\s]+>$/.test(text) ? { text, position: ++position } : { text, position: 0 }));
});
function selectToken(position: number) {
  pinned.value = null;
  selectedToken.value = position;
}

const facts = computed(() => {
  const value = pattern.value;
  if (!value) return [];
  return [
    { label: "Service", icon: ServerIcon, value: value.service || "No service", mono: false },
    { label: "Events", icon: HashIcon, value: value.count.toLocaleString("en-US"), mono: true },
    { label: "Templates", icon: LayersIcon, value: value.templates.length.toLocaleString("en-US"), mono: true },
  ];
});

const SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉";
const subscript = (position: number) => [...String(position)].map((digit) => SUBSCRIPTS[Number(digit)]).join("");
const percent = (ratio: number) => `${(ratio * 100).toFixed(ratio >= 0.1 ? 0 : 1)}%`;
const canExplore = computed(() => props.explore && !!eventsQuery.value);
const menu = computed(() => (canExplore.value ? [[{ label: "Open in Explorer", icon: ChartLineIcon, onSelect: () => void navigateTo(exploreTo.value) }]] : []));
</script>

<template>
  <ResizableSlideover
    v-model:open="open"
    storage-key="explore-pattern"
    :default-width="880"
    :title="pattern?.pattern ?? ''"
    :can-previous="!!neighbours.previous"
    :can-next="!!neighbours.next"
    previous-label="Previous pattern"
    next-label="Next pattern"
    :menu="menu"
    @previous="step(neighbours.previous)"
    @next="step(neighbours.next)"
  >
    <template #title>
      <div class="flex min-w-0 items-stretch gap-2.5">
        <span class="w-0.5 shrink-0 rounded-full" :class="pattern?.field === 'errorTemplate' ? 'bg-(--ui-error)' : 'bg-(--ui-success)'" />
        <p class="min-w-0 font-mono text-sm font-semibold break-all text-(--ui-text-highlighted)">
          <template v-for="(part, index) in parts" :key="index">
            <button
              v-if="part.position"
              type="button"
              class="rounded-sm px-0.5 font-normal text-(--ui-primary) underline decoration-transparent underline-offset-4 transition hover:decoration-current focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
              :class="shownToken?.position === part.position && !showEvents && 'font-semibold decoration-current'"
              :title="`The values of ${part.text}${subscript(part.position)}`"
              @click="selectToken(part.position)"
            >
              {{ part.text }}<sub class="ml-px text-[10px]">{{ part.position }}</sub>
            </button>
            <span v-else>{{ part.text }}</span>
          </template>
        </p>
      </div>
    </template>

    <div v-if="pattern" class="flex flex-1 flex-col">
      <dl class="grid grid-cols-2 gap-x-8 gap-y-2.5 border-b border-(--ui-border) px-4 py-4 text-sm sm:grid-cols-3 sm:px-5">
        <div v-for="fact in facts" :key="fact.label" class="flex min-w-0 flex-col gap-1">
          <dt class="flex items-center gap-1.5 text-xs text-(--ui-text-muted)"><Icon :icon="fact.icon" class="size-3.5 shrink-0 text-(--ui-text-dimmed)" />{{ fact.label }}</dt>
          <dd class="truncate text-(--ui-text-highlighted)" :class="fact.mono && 'font-mono tabular-nums'">
            <Quantity v-if="fact.mono" :text="fact.value" /><template v-else>{{ fact.value }}</template>
          </dd>
        </div>
      </dl>


      <template v-if="showEvents">
        <div v-if="pinned" class="flex items-center gap-2 border-b border-(--ui-border) px-2 py-2 text-sm text-(--ui-text-muted) sm:px-3">
          <Button variant="ghost" size="icon-sm" aria-label="Back to the values" title="Back to the values" @click="pinned = null"><Icon :icon="ArrowLeftIcon" /></Button>
          <p class="min-w-0 flex-1 truncate font-mono text-xs">
            <template v-for="(part, index) in parts" :key="index">
              <span v-if="part.position === pinned.position" class="rounded-sm bg-(--ui-primary)/15 px-0.5 text-(--ui-text-highlighted)">{{ pinned.value.value || "(empty)" }}</span>
              <span v-else :class="part.position ? 'text-(--ui-text-dimmed)' : 'text-(--ui-text-muted)'">{{ part.text }}</span>
            </template>
          </p>
        </div>
        <p v-if="capture && capture.events.hasMore" class="border-b border-(--ui-border) px-4 py-2.5 text-xs text-(--ui-text-muted) sm:px-5">
          The newest <span class="font-mono tabular-nums">{{ capture.events.events.length.toLocaleString("en-US") }}</span> events of the pattern, frozen with the
          snapshot.
        </p>
        <div v-if="failed" class="flex items-center gap-2 bg-(--ui-error)/5 px-4 py-3 text-sm text-(--ui-error) sm:px-5"><Icon :icon="AlertCircleIcon" class="size-4 shrink-0" />{{ failed }}</div>
        <div v-else-if="loading" class="flex flex-col gap-3 px-4 py-4 sm:px-5" aria-busy="true">
          <USkeleton class="h-40 w-full" />
          <USkeleton v-for="n in 8" :key="n" class="h-4 w-full" />
        </div>
        <RawDataView
          v-else-if="events.length"
          :events="events"
          :series="series"
          :total="total"
          :span-ms="timeframe.to - timeframe.from"
          :has-more="hasMore"
          :loading-more="loadingMore"
:query="explore ? (eventsQuery ?? undefined) : undefined"
          @load-more="loadMore"
        />
        <p v-else class="p-6 text-center text-sm text-(--ui-text-muted)">No events match this pattern in the window.</p>
      </template>

      <template v-else>
        <div v-if="tokensLoading || !tokens" class="flex flex-col gap-3 px-4 py-4 sm:px-5" aria-busy="true">
          <USkeleton v-for="n in 6" :key="n" class="h-5 w-full" />
        </div>
        <template v-else>
          <div>
            <section v-if="shownToken">
              <p class="border-b border-(--ui-border) px-4 py-4 font-mono text-sm leading-7 break-all text-(--ui-text-muted) sm:px-5">
                <template v-for="(part, index) in parts" :key="index">
                  <button
                    v-if="part.position"
                    type="button"
                    class="rounded-sm px-1 py-0.5 transition-colors focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
                    :class="
                      part.position === shownToken.position
                        ? 'bg-(--ui-primary)/15 text-(--ui-text-highlighted)'
                        : 'bg-(--ui-bg-accented)/60 text-(--ui-text-dimmed) hover:bg-(--ui-primary)/10 hover:text-(--ui-text-highlighted)'
                    "
                    :aria-pressed="part.position === shownToken.position"
                    @click="selectedToken = part.position"
                  >
                    {{ part.text }}<sub class="ml-px text-[10px]">{{ part.position }}</sub>
                  </button>
                  <span v-else>{{ part.text }}</span>
                </template>
              </p>
              <table class="w-full table-fixed text-sm">
                <thead>
                  <tr class="text-left text-xs text-(--ui-text-muted)">
                    <th class="px-4 pt-3 pb-1.5 font-normal sm:px-5">
                      <span class="font-mono">{{ shownToken.placeholder }}<sub class="ml-px text-[10px]">{{ shownToken.position }}</sub></span>
                    </th>
                    <th class="w-20 px-3 pt-3 pb-1.5 font-normal">Events</th>
                    <th class="w-32 px-3 pt-3 pb-1.5 font-normal">Share</th>
                    <th v-if="durations" class="w-24 px-3 pt-3 pb-1.5 font-normal">p90</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="value in shownToken.values"
                    :key="value.value"
                    class="cursor-pointer border-t border-(--ui-border) transition-colors hover:bg-(--ui-bg-elevated)/60"
                    :title="`Show the events where ${shownToken.placeholder}${subscript(shownToken.position)} is ${value.value}`"
                    @click="pin(shownToken.position, value)"
                  >
                    <td class="truncate px-4 py-2 font-mono text-(--ui-text-highlighted) sm:px-5">{{ value.value || "(empty)" }}</td>
                    <td class="px-3 py-2 font-mono tabular-nums text-(--ui-text)">{{ value.count.toLocaleString("en-US") }}</td>
                    <td class="px-3 py-2">
                      <div class="flex items-center gap-2">
                        <span class="w-10 shrink-0 font-mono text-xs tabular-nums text-(--ui-text)">{{ percent(value.ratio) }}</span>
                        <span class="h-1 flex-1 overflow-hidden rounded-full bg-(--ui-bg-accented)">
                          <span
                            class="block h-full rounded-full"
                            :class="pattern.field === 'errorTemplate' ? 'bg-(--ui-error)' : 'bg-(--ui-success)'"
                            :style="{ width: `${Math.max(2, value.ratio * 100)}%` }"
                          />
                        </span>
                      </div>
                    </td>
                    <td v-if="durations" class="px-3 py-2 font-mono tabular-nums text-(--ui-text-muted)">{{ value.p90DurationMs === null ? "–" : formatDuration(value.p90DurationMs) }}</td>
                  </tr>
                </tbody>
              </table>
            </section>
          </div>
        </template>
      </template>
    </div>
  </ResizableSlideover>
</template>

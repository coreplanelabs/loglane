<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import type { OutlierDimension, OutliersResult, OutlierSelection, OutlierValue, Timeframe } from "@loglane/telemetry/query";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { useApi } from "~/composables/useApi";
import { useChartPalette } from "~/composables/useChartPalette";
import { useEventFieldActions } from "~/composables/useEventFieldActions";
import { getApiError } from "~/utils/api-types";
import { formatCompactValue } from "~/utils/chartPalette";
import { ArrowExpand01Icon, ChevronLeftIcon, ChevronRightIcon, GroupIcon, RefreshIcon, Search01Icon, XIcon } from "~/utils/icons";
import { dimensionHeadline, notableDifferences, searchDimensions } from "~/utils/outliers";
import OutlierDumbbell from "./OutlierDumbbell.vue";
import { withFilter, withGroupBy } from "~/utils/telemetry/field-actions";
import { buildQueryRequest, type ExplorerQuery, type Filter } from "~/utils/telemetry/query";
import { formatTimestamp } from "~/utils/telemetry/results";

// What sets a selection's events apart from the rest of the query's: what the two sides are, the
// notable differences in words, then every field as a card, ranked by how differently its values are
// spread inside and outside the selection. In Explorer a value filters to it and a card groups by its field.
// With `saved` (a snapshot's saved comparison) it shows that and fetches nothing; without a close handler
// it has no close button.
const props = defineProps<{ query?: ExplorerQuery; timeframe?: Timeframe; selection: OutlierSelection; unit?: string; saved?: OutliersResult }>();
const emit = defineEmits<{ close: [] }>();
const closable = !!getCurrentInstance()?.vnode.props?.onClose;

const api = useApi();
const actions = useEventFieldActions();
const { color } = useChartPalette();
const SELECTION = computed(() => color(1));
const BASELINE = computed(() => color(0));
const PAGE = 12;

const result = ref<OutliersResult | null>(null);
const error = ref<string | null>(null);
const loading = ref(false);
const search = ref("");
const page = ref(0);
const expanded = ref<OutlierDimension | null>(null);
let run = 0;

async function load() {
  if (props.saved) {
    result.value = props.saved;
    return;
  }
  if (!props.query || !props.timeframe) return;
  const id = ++run;
  loading.value = true;
  error.value = null;
  try {
    const { parameters } = buildQueryRequest(props.query, { now: props.timeframe.to });
    const next = await api.telemetry.outliers({
      timeframe: props.timeframe,
      datasets: parameters?.datasets,
      filters: parameters?.filters,
      filterCombination: parameters?.filterCombination,
      needle: parameters?.needle,
      selection: props.selection,
    });
    if (id === run) {
      result.value = next;
      page.value = 0;
    }
  } catch (failure) {
    if (id === run) error.value = getApiError("Loglane could not compare the selection.", failure).message;
  } finally {
    if (id === run) loading.value = false;
  }
}
watch(() => JSON.stringify([props.selection, props.timeframe, props.query, !!props.saved]), load, { immediate: true });

const percent = (share: number) => (share === 0 ? "0%" : share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`);
const value = (n: number | undefined) => (n === undefined ? "" : formatCompactValue(n, props.unit));
const within = computed(() => {
  const s = props.selection;
  return s.key ? { key: s.key, range: `${value(s.min)} – ${value(s.max)}` } : null;
});

const notes = computed(() => (result.value ? notableDifferences(result.value.dimensions) : []));
const matching = computed(() => (result.value ? searchDimensions(result.value.dimensions, search.value) : []));
const pages = computed(() => Math.max(1, Math.ceil(matching.value.length / PAGE)));
const shown = computed(() => matching.value.slice(page.value * PAGE, (page.value + 1) * PAGE));
watch(search, () => (page.value = 0));

// A value filters the query to it in Explorer: a listed value by equality, a range by its bounds, the
// missing value by absence. "(other)" stands for many values and does not filter.
function filtersFor(dimension: OutlierDimension, item: OutlierValue): Filter[] | null {
  if (item.value === "(other)") return null;
  if (item.value === "(none)") return [{ key: dimension.key, type: dimension.type, operation: "is_null" }];
  if (dimension.binned) {
    const [lo, hi] = item.value.split(" – ").map(Number);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
    return [
      { key: dimension.key, type: "number", operation: "gte", value: String(lo) },
      { key: dimension.key, type: "number", operation: "lte", value: String(hi) },
    ];
  }
  return [{ key: dimension.key, type: dimension.type, operation: "eq", value: item.value }];
}
function filterTo(dimension: OutlierDimension, item: OutlierValue) {
  const filters = filtersFor(dimension, item);
  if (!actions || !filters) return;
  actions((query) => filters.reduce((next, filter) => withFilter(next, filter), query));
}
function groupBy(dimension: OutlierDimension) {
  actions?.((query) => withGroupBy(query, { key: dimension.key, type: dimension.type, value: null }));
}
</script>

<template>
  <section class="@container border-t border-(--ui-border) bg-(--ui-bg-elevated)/20">
    <header class="flex items-start justify-between gap-3 px-3 pt-4 sm:px-6">
      <div class="min-w-0 text-sm">
        <h3 class="font-semibold text-(--ui-text-highlighted)">Outliers</h3>
        <p class="mt-2 flex flex-wrap items-center gap-x-1.5 text-(--ui-text-muted)">
          <span class="size-2.5 shrink-0 rounded-[3px]" :style="{ backgroundColor: SELECTION }" />
          <span class="font-medium text-(--ui-text-highlighted)">Selection</span> is events between
          <span class="text-(--ui-text)">{{ formatTimestamp(selection.from) }}</span> and <span class="text-(--ui-text)">{{ formatTimestamp(selection.to) }}</span> {{ zoneLabel() }}
          <template v-if="within">
            where <code class="font-mono text-xs text-(--ui-text)">{{ within.key }}</code> is <span class="font-mono text-xs text-(--ui-text)">{{ within.range }}</span>
          </template>
          <span v-if="result" class="text-(--ui-text-dimmed)">({{ result.selection.count.toLocaleString("en-US") }})</span>
        </p>
        <p class="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-(--ui-text-muted)">
          <span class="size-2.5 shrink-0 rounded-[3px]" :style="{ backgroundColor: BASELINE }" />
          <span class="font-medium text-(--ui-text-highlighted)">Baseline</span> is every other event in the query
          <span v-if="result" class="text-(--ui-text-dimmed)">({{ result.baseline.count.toLocaleString("en-US") }})</span>
        </p>
      </div>
      <Button v-if="closable" variant="ghost" size="icon-sm" aria-label="Close outliers" @click="emit('close')"><Icon :icon="XIcon" /></Button>
    </header>

    <div v-if="error" class="flex items-center gap-3 px-3 py-4 text-sm sm:px-6">
      <span class="text-(--ui-error)">{{ error }}</span>
      <Button variant="ghost" size="sm" @click="load"><Icon :icon="RefreshIcon" />Retry</Button>
    </div>
    <div v-else-if="loading && !result" class="grid gap-3 px-3 py-4 @3xl:grid-cols-2 @6xl:grid-cols-3 sm:px-6">
      <USkeleton v-for="n in 6" :key="n" class="h-36 w-full" />
    </div>
    <p v-else-if="result && !result.selection.count" class="px-3 py-4 text-sm text-(--ui-text-muted) sm:px-6">No events in the selection. Select over shaded cells.</p>

    <template v-else-if="result">
      <!-- In words: the values that moved most. -->
      <div class="px-3 pt-5 sm:px-6">
        <h4 class="text-sm font-semibold text-(--ui-text-highlighted)">Notable differences</h4>
        <ul v-if="notes.length" class="mt-2 flex flex-col gap-1.5 text-sm text-(--ui-text-muted)">
          <li v-for="note in notes" :key="note.key" class="flex flex-wrap items-baseline gap-x-1.5">
            <span class="font-mono tabular-nums" :style="{ color: SELECTION }">{{ percent(note.selectionShare) }}</span>
            <span>of the selection has</span>
            <code class="font-mono text-xs text-(--ui-text-highlighted)">{{ note.key }}</code>
            <span>{{ note.binned ? "in" : note.value === "(none)" ? "" : "=" }}</span>
            <code class="font-mono text-xs text-(--ui-text-highlighted)">{{ note.value === "(none)" ? "missing" : note.value }}</code>
            <span>against</span>
            <span class="font-mono tabular-nums" :style="{ color: BASELINE }">{{ percent(note.baselineShare) }}</span>
            <span>of the baseline.</span>
          </li>
        </ul>
        <p v-else class="mt-2 text-sm text-(--ui-text-muted)">Nothing stands out: every field is spread about the same way inside and outside the selection.</p>
        <p v-if="result.selection.sampled < result.selection.count || result.baseline.sampled < result.baseline.count" class="mt-2 text-xs text-(--ui-text-dimmed)">
          Compared on samples of {{ result.selection.sampled.toLocaleString("en-US") }} selected and {{ result.baseline.sampled.toLocaleString("en-US") }} baseline events.
        </p>
      </div>

      <!-- Every field, most different first. -->
      <div class="px-3 pt-6 pb-4 sm:px-6">
        <h4 class="text-sm font-semibold text-(--ui-text-highlighted)">Interesting fields</h4>
        <UInput v-model="search" placeholder="Search fields or values…" :icon="Search01Icon" size="sm" class="mt-2 w-full max-w-md">
          <template #trailing>
            <Button v-if="search" variant="ghost" size="icon-xs" aria-label="Clear search" @click="search = ''"><Icon :icon="XIcon" /></Button>
            <!-- An empty slot falls back to the leading icon, which would show it twice. -->
            <span v-else />
          </template>
        </UInput>
        <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p class="flex flex-wrap items-center gap-1.5 text-xs text-(--ui-text-muted)">
            Try to
            <span class="inline-flex items-center gap-1 rounded bg-(--ui-bg-elevated) px-1.5 py-0.5 text-[11px] font-medium text-(--ui-text)"><Icon :icon="GroupIcon" class="size-3" />Group by</span>
            the fields that look most different between the
            <span class="inline-flex items-center gap-1"><span class="size-2 rounded-[2px]" :style="{ backgroundColor: BASELINE }" />baseline</span> and
            <span class="inline-flex items-center gap-1"><span class="size-2 rounded-[2px]" :style="{ backgroundColor: SELECTION }" />selection</span>.
          </p>
          <div v-if="matching.length" class="flex items-center gap-1 text-xs text-(--ui-text-muted)">
            <span class="tabular-nums">Showing {{ page * PAGE + 1 }} to {{ Math.min(matching.length, (page + 1) * PAGE) }} of {{ matching.length }}</span>
            <Button variant="ghost" size="icon-xs" aria-label="Previous fields" :disabled="page === 0" @click="page--"><Icon :icon="ChevronLeftIcon" /></Button>
            <Button variant="ghost" size="icon-xs" aria-label="Next fields" :disabled="page >= pages - 1" @click="page++"><Icon :icon="ChevronRightIcon" /></Button>
          </div>
        </div>

        <p v-if="!matching.length" class="mt-3 text-sm text-(--ui-text-muted)">{{ search ? "No field or value matches the search." : "No field differs between the selection and the baseline." }}</p>
        <!-- Columns follow the panel's own width, not the window's: a snapshot page draws it in a narrower column. -->
        <div v-else class="mt-3 grid gap-3 @3xl:grid-cols-2 @6xl:grid-cols-3" :class="loading && 'opacity-60'">
          <article v-for="dimension in shown" :key="dimension.key" class="min-w-0 rounded-lg border border-(--ui-border) bg-(--ui-bg) p-3">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <h5 class="truncate font-mono text-xs font-medium text-(--ui-text-highlighted)" :title="dimension.key">{{ dimension.key }}</h5>
                <p v-if="dimensionHeadline(dimension)" class="mt-0.5 text-xs text-(--ui-text-muted)">{{ dimensionHeadline(dimension) }}</p>
              </div>
              <div class="flex shrink-0 items-center">
                <UTooltip v-if="actions" :text="`Group by ${dimension.key}`">
                  <Button variant="ghost" size="icon-xs" :aria-label="`Group by ${dimension.key}`" @click="groupBy(dimension)"><Icon :icon="GroupIcon" /></Button>
                </UTooltip>
                <UTooltip text="Expand">
                  <Button variant="ghost" size="icon-xs" :aria-label="`Expand ${dimension.key}`" @click="expanded = dimension"><Icon :icon="ArrowExpand01Icon" /></Button>
                </UTooltip>
              </div>
            </div>
            <OutlierDumbbell :dimension="dimension" :result="result" :can-filter="actions ? (item) => !!filtersFor(dimension, item) : undefined" @filter="(item) => filterTo(dimension, item)" />
          </article>
        </div>
      </div>
    </template>

    <!-- One field, larger: every value, with the counts behind the shares. -->
    <UModal :open="expanded !== null" :title="expanded?.key ?? ''" :description="expanded ? (dimensionHeadline(expanded) ?? undefined) : undefined" :ui="{ content: 'max-w-5xl', title: 'font-mono text-sm' }" @update:open="(open) => !open && (expanded = null)">
      <template #body>
        <div v-if="expanded" class="flex flex-col gap-3">
          <p class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-(--ui-text-muted)">
            <span class="flex items-center gap-1.5"><span class="size-2.5 rounded-full" :style="{ backgroundColor: BASELINE }" />Baseline<span v-if="result" class="text-(--ui-text-dimmed)">({{ result.baseline.sampled.toLocaleString("en-US") }} sampled)</span></span>
            <span class="flex items-center gap-1.5"><span class="size-2.5 rounded-full" :style="{ backgroundColor: SELECTION }" />Selection<span v-if="result" class="text-(--ui-text-dimmed)">({{ result.selection.sampled.toLocaleString("en-US") }} sampled)</span></span>
            <span v-if="actions" class="text-(--ui-text-dimmed)">Click a value to filter to it.</span>
          </p>
          <OutlierDumbbell
            :dimension="expanded"
            :result="result"
            expanded
            :can-filter="actions ? (item) => !!filtersFor(expanded!, item) : undefined"
            @filter="(item) => { filterTo(expanded!, item); expanded = null; }"
          />
        </div>
      </template>
      <template v-if="actions && expanded" #footer>
        <div class="flex w-full justify-end">
          <Button variant="secondary" size="sm" @click="groupBy(expanded); expanded = null"><Icon :icon="GroupIcon" />Group by {{ expanded.key }}</Button>
        </div>
      </template>
    </UModal>
  </section>
</template>

<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import MarkerModal from "~/components/markers/MarkerModal.vue";
import Quantity from "~/components/Quantity.vue";
import { Icon } from "~/components/ui/icon";
import { useMarkersApi } from "~/composables/api/markers";
import { useApi } from "~/composables/useApi";
import { useReadOnly } from "~/composables/useReadOnly";
import { useChartZoom } from "~/composables/useChartZoom";
import { invalidateMarkers } from "~/composables/useMarkers";
import { useTracePanel } from "~/composables/useTracePanel";
import { getApiError } from "~/utils/api-types";
import { type ChartPoint, grainLabel, pointQuery, zoomWindow } from "~/utils/chart-point";
import { formatChartValue } from "~/utils/chartPalette";
import { CopyIcon, ListIcon, ListTreeIcon, PinIcon, ZoomInIcon } from "~/utils/icons";
import type { MarkerInput } from "~/utils/markers-types";
import { exploreLink } from "~/utils/services-types";
import { buildQueryRequest, encodeExplorerQuery, type ExplorerQuery } from "~/utils/telemetry/query";
import { formatTimestamp } from "~/utils/telemetry/results";
const wp = useWorkspacePath();

// What a click on a chart offers, at the click: a trace or the events of that bucket (and of the clicked
// line's group), a narrower window, a marker at that time, and the value. The trace and events need the
// query behind the chart; zooming needs a page that owns a time range.
const point = defineModel<ChartPoint | null>("point", { required: true });
const props = defineProps<{ query?: ExplorerQuery; domain?: [number, number]; unit?: string }>();

const api = useApi();
const markersApi = useMarkersApi();
const toast = useToast();
const zoom = useChartZoom();
const readOnly = useReadOnly();
const { openTrace } = useTracePanel();

const menu = ref<HTMLElement | null>(null);
const position = ref<{ left: number; top: number }>({ left: 0, top: 0 });
const findingTrace = ref(false);

// Opens at the click, flipped left or up where it would leave the window.
watch(
  point,
  async (current) => {
    if (!current) return;
    position.value = { left: current.clientX + 8, top: current.clientY + 8 };
    await nextTick();
    const box = menu.value?.getBoundingClientRect();
    if (!box) return;
    const left = box.right > window.innerWidth - 8 ? Math.max(8, current.clientX - box.width - 8) : position.value.left;
    const top = box.bottom > window.innerHeight - 8 ? Math.max(8, current.clientY - box.height - 8) : position.value.top;
    position.value = { left, top };
  },
  { flush: "post" },
);

const close = () => (point.value = null);
function onOutside(event: MouseEvent) {
  if (point.value && menu.value && !menu.value.contains(event.target as Node)) close();
}
function onKey(event: KeyboardEvent) {
  if (event.key === "Escape") close();
}
onMounted(() => {
  window.addEventListener("mousedown", onOutside, true);
  window.addEventListener("keydown", onKey);
  window.addEventListener("scroll", close, true);
  window.addEventListener("resize", close);
});
onBeforeUnmount(() => {
  window.removeEventListener("mousedown", onOutside, true);
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("scroll", close, true);
  window.removeEventListener("resize", close);
});

const zoomTo = computed(() => (point.value && zoom && props.domain ? zoomWindow(point.value.time, point.value.grainMs, props.domain) : null));

// The slowest trace of the bucket and group (the one a spike is made of), with the others behind it
// in the panel's back and forward.
async function viewTrace() {
  const current = point.value;
  if (!current || !props.query) return;
  findingTrace.value = true;
  try {
    const query = pointQuery(props.query, current, "traces");
    const result = await api.telemetry.query({ ...buildQueryRequest(query, { now: Date.now() }), limit: 50 });
    const traces = [...(result.traces ?? [])].sort((a, b) => b.traceDurationMs - a.traceDurationMs);
    const [slowest] = traces;
    if (!slowest) {
      toast.add({ title: "No trace in this bucket", description: "Nothing it counted belongs to a trace." });
      return;
    }
    close();
    openTrace(slowest, { list: traces });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not look for a trace.", error).message, color: "error" });
  } finally {
    findingTrace.value = false;
  }
}

function viewEvents() {
  const current = point.value;
  if (!current || !props.query) return;
  close();
  void navigateTo(wp(exploreLink(pointQuery(props.query, current, "events"), encodeExplorerQuery)));
}

function zoomIn() {
  if (!zoomTo.value || !zoom) return;
  const [from, to] = zoomTo.value;
  close();
  zoom(from, to);
}

async function copyValue() {
  const value = point.value?.value;
  if (value === null || value === undefined) return;
  await navigator.clipboard.writeText(String(value));
  toast.add({ title: "Copied the value", description: String(value) });
  close();
}

// The marker form opens on the clicked time, on the clicked group's service when there is one.
const markerOpen = ref(false);
const markerSaving = ref(false);
const markerDefaults = ref<Partial<MarkerInput>>({});
function addMarker() {
  const current = point.value;
  if (!current) return;
  const service = current.groups.find((group) => group.key === "$metadata.service")?.value;
  markerDefaults.value = { startTime: current.time, type: "custom", ...(typeof service === "string" ? { service } : {}) };
  close();
  markerOpen.value = true;
}
async function saveMarker(input: MarkerInput) {
  markerSaving.value = true;
  try {
    await markersApi.create(input);
    markerOpen.value = false;
    invalidateMarkers();
    toast.add({ title: "Added the marker" });
  } catch (error) {
    toast.add({ title: getApiError("The marker was not saved.", error).message, color: "error" });
  } finally {
    markerSaving.value = false;
  }
}

const ITEM =
  "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm text-(--ui-text) hover:bg-(--ui-bg-elevated) disabled:pointer-events-none disabled:opacity-50";
</script>

<template>
  <Teleport to="body">
    <div
      v-if="point"
      ref="menu"
      role="menu"
      class="fixed z-50 w-60 overflow-hidden rounded-lg border border-(--ui-border) bg-(--ui-bg) shadow-lg"
      :style="{ left: `${position.left}px`, top: `${position.top}px` }"
    >
      <div class="border-b border-(--ui-border) bg-(--ui-bg-elevated)/60 px-3 py-2">
        <p class="text-sm font-medium text-(--ui-text-highlighted)">
          {{ formatTimestamp(point.time) }} {{ zoneLabel() }} <span class="font-normal text-(--ui-text-muted)">({{ grainLabel(point.grainMs) }})</span>
        </p>
        <p v-if="point.label !== null || point.value !== null" class="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-(--ui-text-muted)">
          <span v-if="point.color" class="size-2 shrink-0 rounded-full" :style="{ backgroundColor: point.color }" />
          <span class="min-w-0 truncate">{{ point.label }}</span>
          <Quantity v-if="point.value !== null" class="ml-auto shrink-0 font-mono text-(--ui-text)" :text="formatChartValue(point.value, unit)" />
        </p>
      </div>
      <div class="flex flex-col p-1">
        <button v-if="query" type="button" role="menuitem" :class="ITEM" :disabled="findingTrace" @click="viewTrace">
          <Icon :icon="findingTrace ? 'i-lucide-loader-circle' : ListTreeIcon" class="size-4 text-(--ui-text-muted)" :class="findingTrace && 'animate-spin'" />View trace
        </button>
        <button v-if="query" type="button" role="menuitem" :class="ITEM" @click="viewEvents"><Icon :icon="ListIcon" class="size-4 text-(--ui-text-muted)" />View events</button>
        <button v-if="zoomTo" type="button" role="menuitem" :class="ITEM" @click="zoomIn"><Icon :icon="ZoomInIcon" class="size-4 text-(--ui-text-muted)" />Zoom in</button>
        <button v-if="!readOnly" type="button" role="menuitem" :class="ITEM" @click="addMarker"><Icon :icon="PinIcon" class="size-4 text-(--ui-text-muted)" />Add marker</button>
        <button type="button" role="menuitem" :class="ITEM" :disabled="point.value === null" @click="copyValue"><Icon :icon="CopyIcon" class="size-4 text-(--ui-text-muted)" />Copy value</button>
      </div>
    </div>
  </Teleport>
  <MarkerModal v-model:open="markerOpen" :marker="null" :busy="markerSaving" :defaults="markerDefaults" @submit="saveMarker" />
</template>

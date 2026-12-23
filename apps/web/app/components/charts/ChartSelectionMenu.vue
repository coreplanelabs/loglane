<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import MarkerModal from "~/components/markers/MarkerModal.vue";
import { Icon } from "~/components/ui/icon";
import { useMarkersApi } from "~/composables/api/markers";
import { useReadOnly } from "~/composables/useReadOnly";
import { useChartZoom } from "~/composables/useChartZoom";
import { invalidateMarkers } from "~/composables/useMarkers";
import { getApiError } from "~/utils/api-types";
import { ChartColumnIcon, PinIcon, ZoomInIcon } from "~/utils/icons";
import type { MarkerInput } from "~/utils/markers-types";
import { formatTimestamp } from "~/utils/telemetry/results";

// What a span dragged on a chart offers, beside the selection: explain it (Outliers, where the chart can),
// zoom the page to it (where the page owns a range), or mark it as a range marker. The selection stays on
// the chart after the menu closes; `adjustable` says it can be dragged to change it.
const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ anchor: { clientX: number; clientY: number }; range: { from: number; to: number }; detail?: string; outliers?: boolean; adjustable?: boolean }>();
const emit = defineEmits<{ outliers: [] }>();

const zoom = useChartZoom();
const readOnly = useReadOnly();
const markersApi = useMarkersApi();
const toast = useToast();

const menu = ref<HTMLElement | null>(null);
const position = ref({ left: 0, top: 0 });

watch(
  [open, () => props.anchor],
  async ([isOpen]) => {
    if (!isOpen) return;
    position.value = { left: props.anchor.clientX + 12, top: props.anchor.clientY + 12 };
    await nextTick();
    const box = menu.value?.getBoundingClientRect();
    if (!box) return;
    const left = box.right > window.innerWidth - 8 ? Math.max(8, props.anchor.clientX - box.width - 12) : position.value.left;
    const top = box.bottom > window.innerHeight - 8 ? Math.max(8, props.anchor.clientY - box.height - 12) : position.value.top;
    position.value = { left, top };
  },
  // A menu can mount already open (a line chart shows it with the selection), so it places itself at once too.
  { flush: "post", deep: true, immediate: true },
);

const close = () => (open.value = false);
function onOutside(event: MouseEvent) {
  if (open.value && menu.value && !menu.value.contains(event.target as Node)) close();
}
function onKey(event: KeyboardEvent) {
  if (event.key === "Escape") close();
}
onMounted(() => {
  window.addEventListener("mousedown", onOutside, true);
  window.addEventListener("keydown", onKey);
  window.addEventListener("scroll", close, true);
});
onBeforeUnmount(() => {
  window.removeEventListener("mousedown", onOutside, true);
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("scroll", close, true);
});

function explain() {
  close();
  emit("outliers");
}
function zoomIn() {
  close();
  zoom?.(props.range.from, props.range.to);
}

const markerOpen = ref(false);
const markerSaving = ref(false);
function addMarker() {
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

const ITEM = "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm text-(--ui-text) hover:bg-(--ui-bg-elevated)";
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      ref="menu"
      role="menu"
      class="fixed z-50 w-64 overflow-hidden rounded-lg border border-(--ui-border) bg-(--ui-bg) shadow-lg"
      :style="{ left: `${position.left}px`, top: `${position.top}px` }"
    >
      <div class="border-b border-(--ui-border) bg-(--ui-bg-elevated)/60 px-3 py-2">
        <p class="text-xs font-medium text-(--ui-text-highlighted)">{{ formatTimestamp(range.from) }} – {{ formatTimestamp(range.to) }} {{ zoneLabel() }}</p>
        <p v-if="detail" class="mt-0.5 truncate font-mono text-xs text-(--ui-text-muted)">{{ detail }}</p>
        <p v-if="adjustable" class="mt-1 text-[11px] text-(--ui-text-dimmed)">Drag the corners to change the selection</p>
      </div>
      <div class="flex flex-col p-1">
        <button v-if="outliers" type="button" role="menuitem" :class="ITEM" @click="explain"><Icon :icon="ChartColumnIcon" class="size-4 text-(--ui-text-muted)" />Find outliers</button>
        <button v-if="zoom" type="button" role="menuitem" :class="ITEM" @click="zoomIn"><Icon :icon="ZoomInIcon" class="size-4 text-(--ui-text-muted)" />Zoom in to this time range</button>
        <button v-if="!readOnly" type="button" role="menuitem" :class="ITEM" @click="addMarker"><Icon :icon="PinIcon" class="size-4 text-(--ui-text-muted)" />Add marker</button>
      </div>
    </div>
  </Teleport>
  <MarkerModal v-model:open="markerOpen" :marker="null" :busy="markerSaving" :defaults="{ startTime: range.from, endTime: range.to, type: 'custom' }" @submit="saveMarker" />
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import ResizableSlideover from "~/components/ResizableSlideover.vue";
import MarkerDetails from "~/components/markers/MarkerDetails.vue";
import MarkerModal from "~/components/markers/MarkerModal.vue";
import { useMarkersApi } from "~/composables/api/markers";
import { useMarkerPanel } from "~/composables/useMarkerPanel";
import { invalidateMarkers } from "~/composables/useMarkers";
import { getApiError } from "~/utils/api-types";
import { ArrowExpand01Icon, ChartLineIcon, PencilIcon, TrashIcon } from "~/utils/icons";
import { siblingIds } from "~/utils/panel-links";
import { exploreAroundMarker, type Marker, type MarkerInput, type MarkerTab } from "~/utils/markers-types";
const wp = useWorkspacePath();

// The one right-hand marker panel of the app, mounted in the app layout. Whatever opened it (a chart's
// marker, a row of the Markers list) set the marker through useMarkerPanel; this loads its latest copy
// and offers its actions.
const { marker, siblings, close } = useMarkerPanel();
const api = useMarkersApi();
const toast = useToast();

const open = computed({
  get: () => marker.value !== null,
  set: (value: boolean) => {
    if (!value) close();
  },
});
// The open tab stays as the panel steps from marker to marker, so impacts or changes compare side by side.
const tab = ref<MarkerTab>("overview");
// Set when the API says the marker is gone (deleted elsewhere since the chart loaded it).
const missing = ref(false);

watch(
  () => marker.value?.id,
  async (id) => {
    missing.value = false;
    if (!id) return;
    try {
      const latest = await api.get(id);
      if (marker.value?.id === id) marker.value = latest;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode ?? (error as { response?: { status?: number } }).response?.status;
      if (status === 404 && marker.value?.id === id) missing.value = true;
    }
  },
);

const editorOpen = ref(false);
const saving = ref(false);
const deleteOpen = ref(false);
const removing = ref(false);

async function save(input: MarkerInput) {
  const current = marker.value;
  if (!current) return;
  saving.value = true;
  try {
    marker.value = await api.update(current.id, { ...input, version: current.version });
    editorOpen.value = false;
    invalidateMarkers();
    toast.add({ title: "Saved the marker" });
  } catch (error) {
    toast.add({ title: getApiError("The marker was not saved.", error).message, color: "error" });
  } finally {
    saving.value = false;
  }
}

async function remove() {
  const current = marker.value;
  if (!current) return;
  removing.value = true;
  try {
    await api.remove(current.id);
    invalidateMarkers();
    toast.add({ title: "Deleted the marker" });
    deleteOpen.value = false;
    close();
  } catch (error) {
    toast.add({ title: getApiError("The marker was not deleted.", error).message, color: "error" });
  } finally {
    removing.value = false;
  }
}

function go(to: Parameters<typeof navigateTo>[0]) {
  close();
  void navigateTo(to);
}
const fullPage = (current: Marker) => wp(`/markers/${encodeURIComponent(current.id)}`);

// Back and forward step through the markers of the chart or list the panel was opened from.
const neighbours = computed(() => siblingIds(siblings.value, marker.value?.id, (item) => item.id));
function step(id: string | null) {
  const next = id ? siblings.value.find((item) => item.id === id) : undefined;
  if (next) marker.value = next;
}

const menu = computed<DropdownMenuItem[][]>(() => {
  const current = marker.value;
  if (!current) return [];
  return [
    [
      {
        label: "Edit…",
        icon: PencilIcon,
        disabled: missing.value,
        onSelect: () => {
          editorOpen.value = true;
        },
      },
      { label: "Open in Explorer", icon: ChartLineIcon, onSelect: () => go(wp(exploreAroundMarker(current))) },
      { label: "Open full page", icon: ArrowExpand01Icon, onSelect: () => go({ path: fullPage(current), query: tab.value === "overview" ? {} : { tab: tab.value } }) },
    ],
    [
      {
        label: "Delete…",
        icon: TrashIcon,
        color: "error" as const,
        disabled: missing.value,
        onSelect: () => {
          deleteOpen.value = true;
        },
      },
    ],
  ];
});
</script>

<template>
  <ResizableSlideover
    v-model:open="open"
    storage-key="marker"
    :title="marker?.name ?? 'Marker'"
    :default-width="560"
    :can-previous="!!neighbours.previous"
    :can-next="!!neighbours.next"
    previous-label="Previous marker"
    next-label="Next marker"
    :share-path="marker ? fullPage(marker) : null"
    :menu="menu"
    @previous="step(neighbours.previous)"
    @next="step(neighbours.next)"
  >
    <p v-if="missing" class="border-b border-(--ui-border) bg-(--ui-warning)/10 px-4 py-2.5 text-sm text-(--ui-warning) sm:px-5">This marker has been deleted.</p>
    <MarkerDetails v-if="marker" v-model:tab="tab" :marker="marker" @select="marker = $event" />

    <MarkerModal v-model:open="editorOpen" :marker="marker" :busy="saving" @submit="save" />
    <ConfirmModal
      v-model:open="deleteOpen"
      :title="`Delete “${marker?.name ?? ''}”?`"
      description="It goes from every chart. This cannot be undone."
      confirm-label="Delete marker"
      :busy="removing"
      @confirm="remove"
    />
  </ResizableSlideover>
</template>

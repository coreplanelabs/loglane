<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import MarkerDetails from "~/components/markers/MarkerDetails.vue";
import MarkerModal from "~/components/markers/MarkerModal.vue";
import { useMarkersApi } from "~/composables/api/markers";
import { useBreadcrumbLabel } from "~/composables/useBreadcrumbs";
import { invalidateMarkers } from "~/composables/useMarkers";
import { getApiError } from "~/utils/api-types";
import { ChartLineIcon, EllipsisIcon, PencilIcon, TrashIcon } from "~/utils/icons";
import { exploreAroundMarker, type Marker, type MarkerInput, type MarkerTab, markerTabFrom } from "~/utils/markers-types";
const wp = useWorkspacePath();

definePageMeta({ layout: "app", middleware: ["auth"] });

// One marker, in the same tabs as the right-hand panel; the open tab is in `?tab=` so a link opens it.
const route = useRoute();
const router = useRouter();
const api = useMarkersApi();
const toast = useToast();
const tab = computed<MarkerTab>({
  get: () => markerTabFrom(route.query.tab),
  set: (value) => void router.replace({ query: { ...route.query, tab: value === "overview" ? undefined : value } }),
});
// A previous or nearby marker opens on its own page, on the same tab.
const openMarker = (other: Marker) => navigateTo(wp({ path: `/markers/${encodeURIComponent(other.id)}`, query: route.query }));

const id = computed(() => String(route.params.id));
const marker = ref<Marker | null | undefined>(undefined);
const failed = ref<string | null>(null);
useSeoMeta({ title: () => `${marker.value?.name ?? "Marker"} · Markers · Loglane` });
useBreadcrumbLabel(() => marker.value?.name);

async function load() {
  failed.value = null;
  try {
    marker.value = await api.get(id.value);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode ?? (error as { response?: { status?: number } }).response?.status;
    if (status === 404) marker.value = null;
    else failed.value = getApiError("Loglane could not load the marker.", error).message;
  }
}
watch(id, load, { immediate: true });

const editorOpen = ref(false);
const saving = ref(false);
const deleteOpen = ref(false);
const removing = ref(false);

async function save(input: MarkerInput) {
  if (!marker.value) return;
  saving.value = true;
  try {
    marker.value = await api.update(marker.value.id, { ...input, version: marker.value.version });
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
  if (!marker.value) return;
  removing.value = true;
  try {
    await api.remove(marker.value.id);
    invalidateMarkers();
    toast.add({ title: "Deleted the marker" });
    await navigateTo(wp("/markers"));
  } catch (error) {
    toast.add({ title: getApiError("The marker was not deleted.", error).message, color: "error" });
  } finally {
    removing.value = false;
    deleteOpen.value = false;
  }
}

const menu = computed(() => [
  [
    {
      label: "Delete…",
      icon: TrashIcon,
      color: "error" as const,
      onSelect: () => {
        deleteOpen.value = true;
      },
    },
  ],
]);
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader :title="marker?.name ?? 'Marker'" bordered>
      <template v-if="marker" #actions>
        <Button variant="secondary" size="sm" @click="navigateTo(wp(exploreAroundMarker(marker)))"><Icon :icon="ChartLineIcon" />Explorer around it</Button>
        <Button variant="secondary" size="sm" @click="editorOpen = true"><Icon :icon="PencilIcon" />Edit</Button>
        <UDropdownMenu :items="menu" :content="{ align: 'end', side: 'bottom', sideOffset: 8 }">
          <Button variant="ghost" size="icon-sm" aria-label="Marker actions"><Icon :icon="EllipsisIcon" /></Button>
        </UDropdownMenu>
      </template>
    </PageHeader>

    <p v-if="failed" class="border-b border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">{{ failed }}</p>
    <div v-else-if="marker === undefined" class="flex flex-col">
      <div class="grid grid-cols-2 border-b border-(--ui-border) sm:grid-cols-4">
        <div v-for="n in 4" :key="n" class="flex flex-col gap-2 border-r border-(--ui-border) px-3 py-4 sm:px-6"><USkeleton class="h-3 w-16" /><USkeleton class="h-4 w-28" /></div>
      </div>
      <div class="px-3 py-4 sm:px-6"><USkeleton class="h-52 w-full" /></div>
    </div>
    <div v-else-if="marker === null" class="flex flex-col items-center gap-3 border-b border-(--ui-border) px-6 py-16 text-center">
      <p class="text-sm font-medium text-(--ui-text-highlighted)">This marker does not exist</p>
      <p class="text-sm text-(--ui-text-muted)">It may have been deleted. See the others on the <NuxtLink :to="wp('/markers')" class="underline underline-offset-2">Markers page</NuxtLink>.</p>
    </div>

    <MarkerDetails v-else v-model:tab="tab" :marker="marker" page @select="openMarker" />

    <MarkerModal v-model:open="editorOpen" :marker="marker ?? null" :busy="saving" @submit="save" />
    <ConfirmModal
      v-model:open="deleteOpen"
      :title="`Delete “${marker?.name ?? ''}”?`"
      description="It goes from every chart. This cannot be undone."
      confirm-label="Delete marker"
      :busy="removing"
      @confirm="remove"
    />
  </div>
</template>

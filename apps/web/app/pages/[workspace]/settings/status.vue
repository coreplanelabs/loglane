<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import ConfirmModal from "~/components/alerts/ConfirmModal.vue";
import ResizableSlideover from "~/components/ResizableSlideover.vue";
import StatusText from "~/components/StatusText.vue";
import EndpointCard from "~/components/status/EndpointCard.vue";
import EndpointDetails from "~/components/status/EndpointDetails.vue";
import EndpointModal from "~/components/status/EndpointModal.vue";
import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { Input } from "~/components/ui/input";
import { useAlertsApi } from "~/composables/api/alerts";
import { type Destination, type Endpoint, ENDPOINT_STATUS_META, type EndpointDraft, endpointState } from "~/utils/alerts-types";
import { getApiError } from "~/utils/api-types";
import { AlertCircleIcon, CircleIcon, PencilIcon, PlusIcon, RadarIcon, RefreshIcon, TrashIcon } from "~/utils/icons";
import { siblingIds } from "~/utils/panel-links";
import { TABLE_GUTTER } from "~/utils/table-rows";

definePageMeta({ layout: "app", middleware: ["auth"] });
useSeoMeta({ title: "Status · Loglane" });

const api = useAlertsApi();
const toast = useToast();
const route = useRoute();
const router = useRouter();
const wp = useWorkspacePath();

const endpoints = ref<Endpoint[] | null>(null);
const destinations = ref<Destination[] | null>(null);
const failed = ref<string | null>(null);
const reloading = ref(false);
const now = ref(Date.now());

async function load() {
  reloading.value = true;
  try {
    endpoints.value = await api.endpoints.list();
    failed.value = null;
  } catch (error) {
    failed.value = getApiError("Loglane could not load the endpoints.", error).message;
    if (endpoints.value) toast.add({ title: failed.value, color: "error" });
  } finally {
    now.value = Date.now();
    reloading.value = false;
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void load();
  api.destinations
    .list()
    .then((result) => {
      destinations.value = result.destinations;
    })
    .catch(() => {
      destinations.value = [];
    });
  timer = setInterval(() => void load(), 30_000);
});
onBeforeUnmount(() => clearInterval(timer));

// ---------- search, filter, sort, groups ----------

const search = ref("");
const filter = ref("all");
const sort = ref("name");
const FILTERS = [
  { value: "all", label: "All" },
  { value: "up", label: "Healthy" },
  { value: "down", label: "Unhealthy" },
];
const SORTS = [
  { value: "name", label: "Name" },
  { value: "status", label: "Unhealthy first" },
  { value: "slowest", label: "Slowest first" },
];
const ORDER = { down: 0, pending: 1, up: 2, disabled: 3 };
const lastResponse = (endpoint: Endpoint) => endpoint.results.at(-1)?.responseTimeMs ?? -1;

const shown = computed(() => {
  const text = search.value.trim().toLowerCase();
  const rows = (endpoints.value ?? []).filter(
    (endpoint) =>
      (filter.value === "all" || endpointState(endpoint) === filter.value) &&
      (!text || [endpoint.name, endpoint.group, endpoint.url].some((field) => field.toLowerCase().includes(text))),
  );
  return rows.sort((a, b) => {
    const by = sort.value === "status" ? ORDER[endpointState(a)] - ORDER[endpointState(b)] : sort.value === "slowest" ? lastResponse(b) - lastResponse(a) : 0;
    return by || a.name.localeCompare(b.name);
  });
});

// By group, those without one last. A heading shows only once something has a group.
const groups = computed(() => {
  const byName = Map.groupBy(shown.value, (endpoint) => endpoint.group);
  return [...byName].map(([name, items]) => ({ name, items })).sort((a, b) => Number(!a.name) - Number(!b.name) || a.name.localeCompare(b.name));
});
const ordered = computed(() => groups.value.flatMap((group) => group.items));
const groupNames = computed(() => [...new Set((endpoints.value ?? []).map((endpoint) => endpoint.group).filter(Boolean))].sort());
const down = computed(() => (endpoints.value ?? []).filter((endpoint) => endpointState(endpoint) === "down").length);

// ---------- the panel, in the URL so an incident or a notification can link to it ----------

const openId = computed({
  get: () => (typeof route.query.endpoint === "string" ? route.query.endpoint : null),
  set: (id: string | null) => void router.replace({ query: { ...route.query, endpoint: id ?? undefined } }),
});
const opened = computed(() => endpoints.value?.find((endpoint) => endpoint.id === openId.value) ?? null);
const panelOpen = computed({
  get: () => opened.value !== null,
  set: (open: boolean) => {
    if (!open) openId.value = null;
  },
});
const neighbours = computed(() => siblingIds(ordered.value, openId.value ?? undefined, (endpoint) => endpoint.id));

// ---------- check, create, edit, delete ----------

const replace = (next: Endpoint) => {
  now.value = Date.now();
  endpoints.value = (endpoints.value ?? []).map((endpoint) => (endpoint.id === next.id ? next : endpoint));
};

const checking = ref(false);
async function checkNow(endpoint: Endpoint) {
  checking.value = true;
  try {
    replace(await api.endpoints.check(endpoint.id));
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not check the endpoint.", error).message, color: "error" });
  } finally {
    checking.value = false;
  }
}

const editing = ref<Endpoint | null>(null);
const modalOpen = ref(false);
const busy = ref(false);
function edit(endpoint: Endpoint | null) {
  editing.value = endpoint;
  modalOpen.value = true;
}
async function submit(draft: EndpointDraft) {
  busy.value = true;
  try {
    if (editing.value) await api.endpoints.update(editing.value.id, { ...draft, version: editing.value.version });
    else await api.endpoints.create(draft);
    modalOpen.value = false;
    await load();
    // Its first check runs straight away: show it once it is in.
    setTimeout(() => void load(), 3_000);
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not save the endpoint.", error).message, color: "error" });
  } finally {
    busy.value = false;
  }
}
async function setEnabled(endpoint: Endpoint, enabled: boolean) {
  try {
    replace(await api.endpoints.update(endpoint.id, { enabled, version: endpoint.version }));
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not change the endpoint.", error).message, color: "error" });
  }
}

const deleting = ref<Endpoint | null>(null);
const deleteOpen = computed({
  get: () => deleting.value !== null,
  set: (value) => {
    if (!value) deleting.value = null;
  },
});
const deleteBusy = ref(false);
async function remove() {
  if (!deleting.value) return;
  deleteBusy.value = true;
  try {
    await api.endpoints.remove(deleting.value.id);
    if (openId.value === deleting.value.id) openId.value = null;
    deleting.value = null;
    await load();
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not delete the endpoint.", error).message, color: "error" });
  } finally {
    deleteBusy.value = false;
  }
}

const menu = computed<DropdownMenuItem[][]>(() => {
  const endpoint = opened.value;
  if (!endpoint) return [];
  return [
    [
      { label: "Edit…", icon: PencilIcon, onSelect: () => edit(endpoint) },
      { label: endpoint.enabled ? "Disable" : "Enable", icon: CircleIcon, onSelect: () => void setEnabled(endpoint, !endpoint.enabled) },
    ],
    [{ label: "Delete…", icon: TrashIcon, color: "error" as const, onSelect: () => (deleting.value = endpoint) }],
  ];
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <PageHeader title="Status" description="Endpoints called on a schedule, and how they answered.">
      <template #actions>
        <Button size="sm" @click="edit(null)"><Icon :icon="PlusIcon" />New endpoint</Button>
      </template>
    </PageHeader>

    <div v-if="failed && !endpoints" class="flex flex-col items-center gap-3 border-y border-(--ui-border) px-6 py-16 text-center">
      <Icon :icon="AlertCircleIcon" class="size-6 text-(--ui-error)" />
      <p class="text-sm text-(--ui-text-highlighted)">{{ failed }}</p>
      <Button variant="secondary" size="sm" :loading="reloading" @click="load">Try again</Button>
    </div>

    <div v-else-if="endpoints && !endpoints.length" class="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-4 py-16 text-center">
      <Icon :icon="RadarIcon" class="size-8 text-(--ui-text-dimmed)" />
      <div class="space-y-1">
        <p class="text-sm font-medium text-(--ui-text-highlighted)">No endpoints yet</p>
        <p class="max-w-sm text-sm text-pretty text-(--ui-text-muted)">Add a URL and Loglane calls it on a schedule. You hear about it when it stops answering as it should.</p>
      </div>
      <Button size="sm" @click="edit(null)"><Icon :icon="PlusIcon" />New endpoint</Button>
    </div>

    <template v-else-if="endpoints">
      <div class="flex flex-wrap items-center gap-2 border-b border-(--ui-border) py-2" :class="TABLE_GUTTER.band">
        <Input v-model="search" type="search" size="sm" class="w-64 max-w-full" placeholder="Search endpoints" aria-label="Search endpoints" />
        <USelect v-model="filter" :items="FILTERS" size="sm" class="w-32" aria-label="Show" />
        <USelect v-model="sort" :items="SORTS" size="sm" class="w-40" aria-label="Sort by" />
        <span class="ml-auto text-xs" :class="down ? 'text-(--ui-error)' : 'text-(--ui-text-muted)'">{{ down ? `${down} of ${endpoints.length} unhealthy` : `${endpoints.length} ${endpoints.length === 1 ? "endpoint" : "endpoints"}` }}</span>
        <Button variant="ghost" size="icon-sm" aria-label="Refresh" :loading="reloading" @click="load"><Icon :icon="RefreshIcon" /></Button>
      </div>

      <p v-if="!shown.length" class="px-6 py-16 text-center text-sm text-(--ui-text-muted)">No endpoints match</p>
      <section v-for="group in groups" :key="group.name">
        <h2 v-if="groupNames.length" class="border-b border-(--ui-border) bg-(--ui-bg-elevated)/40 py-2 text-xs font-medium text-(--ui-text-muted)" :class="TABLE_GUTTER.band">{{ group.name || "No group" }}</h2>
        <div class="grid gap-px border-b border-(--ui-border) bg-(--ui-border) md:grid-cols-2 xl:grid-cols-3">
          <EndpointCard v-for="endpoint in group.items" :key="endpoint.id" :endpoint="endpoint" :now="now" @open="openId = endpoint.id" />
          <!-- Fills the last row, so the grid's hairline colour does not show through. -->
          <div v-if="group.items.length % 2" class="hidden bg-(--ui-bg) md:block xl:hidden" />
          <div v-if="group.items.length % 3" class="hidden bg-(--ui-bg) xl:block" :class="group.items.length % 3 === 1 && 'xl:col-span-2'" />
        </div>
      </section>
    </template>

    <ResizableSlideover
      v-model:open="panelOpen"
      storage-key="endpoint"
      :title="opened?.name ?? 'Endpoint'"
      :default-width="680"
      :can-previous="!!neighbours.previous"
      :can-next="!!neighbours.next"
      previous-label="Previous endpoint"
      next-label="Next endpoint"
      :share-path="opened ? wp(`/settings/status?endpoint=${opened.id}`) : null"
      :menu="menu"
      @previous="openId = neighbours.previous ?? openId"
      @next="openId = neighbours.next ?? openId"
    >
      <template v-if="opened" #subtitle>
        <span class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
          <StatusText :meta="ENDPOINT_STATUS_META[endpointState(opened)]" />
          <a :href="opened.url" target="_blank" rel="noreferrer" class="min-w-0 truncate underline-offset-2 hover:underline">{{ opened.url }}</a>
        </span>
      </template>
      <template v-if="opened?.enabled" #actions>
        <Button size="xs" variant="secondary" :loading="checking" @click="checkNow(opened)">Check now</Button>
      </template>
      <EndpointDetails v-if="opened" :endpoint="opened" />
    </ResizableSlideover>

    <EndpointModal v-model:open="modalOpen" :endpoint="editing" :groups="groupNames" :destinations="destinations" :busy="busy" @submit="submit" />
    <ConfirmModal
      v-model:open="deleteOpen"
      :title="`Delete “${deleting?.name ?? ''}”?`"
      description="Its check history goes too. Past incidents stay."
      confirm-label="Delete"
      :busy="deleteBusy"
      @confirm="remove"
    />
  </div>
</template>

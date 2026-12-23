<script setup lang="ts">
import { zoneLabel } from "~/utils/timezone";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  fromUtcInput,
  MARKER_STATUS_LABELS,
  MARKER_STATUSES,
  MARKER_TYPES,
  type Marker,
  type MarkerInput,
  type MarkerStatus,
  markerTypeLabel,
  toUtcInput,
} from "~/utils/markers-types";

// Creates or edits a marker. Times are entered in the zone the page shows; a marker with an end is a range.
// `defaults` prefill a new marker, as a chart's "Add marker" does with the clicked time and service, or a
// selection's time range.
const props = defineProps<{ marker: Marker | null; busy?: boolean; defaults?: Partial<Pick<MarkerInput, "name" | "type" | "service" | "startTime" | "endTime">> }>();
const emit = defineEmits<{ submit: [input: MarkerInput] }>();
const open = defineModel<boolean>("open", { required: true });

const name = ref("");
const type = ref<string>("deployment");
const service = ref("");
const start = ref("");
const isRange = ref(false);
const end = ref("");
const url = ref("");
const description = ref("");
// The release details; a CI step usually sends them, and they can be corrected here.
const environment = ref("");
const release = ref("");
const status = ref<MarkerStatus | "none">("none");
const repository = ref("");
const commit = ref("");
const gitRef = ref("");
const formId = "marker-modal";

watch(open, (isOpen) => {
  if (!isOpen) return;
  const current = props.marker;
  const defaults = current ? undefined : props.defaults;
  const now = defaults?.startTime ?? Date.now();
  name.value = current?.name ?? defaults?.name ?? "";
  type.value = current?.type ?? defaults?.type ?? "deployment";
  service.value = current?.service ?? defaults?.service ?? "";
  start.value = toUtcInput(current?.startTime ?? now);
  // A chart selection prefills a range: its start and end.
  isRange.value = current ? current.endTime !== null : typeof defaults?.endTime === "number";
  end.value = toUtcInput(current?.endTime ?? defaults?.endTime ?? (current?.startTime ?? now) + 30 * 60_000);
  url.value = current?.url ?? "";
  description.value = current?.description ?? "";
  environment.value = current?.environment ?? "";
  release.value = current?.release ?? "";
  status.value = current?.status ?? "none";
  repository.value = current?.repository ?? "";
  commit.value = current?.commit ?? "";
  gitRef.value = current?.ref ?? "";
});

const statusItems = [{ label: "No status", value: "none" }, ...MARKER_STATUSES.map((value) => ({ label: MARKER_STATUS_LABELS[value], value }))];

// The suggested types, plus a custom one an API call stored.
const typeItems = computed(() => {
  const values: string[] = [...MARKER_TYPES];
  if (props.marker?.type && !values.includes(props.marker.type)) values.push(props.marker.type);
  return values.map((value) => ({ label: markerTypeLabel(value), value }));
});

const startMs = computed(() => fromUtcInput(start.value));
const endMs = computed(() => (isRange.value ? fromUtcInput(end.value) : null));

const problem = computed(() => {
  if (!name.value.trim()) return "Give it a name.";
  if (startMs.value === null) return "Pick when it happened.";
  if (isRange.value && endMs.value === null) return "Pick when it ended.";
  if (endMs.value !== null && startMs.value !== null && endMs.value < startMs.value) return "It cannot end before it starts.";
  if (url.value.trim() && !/^https?:\/\/\S+$/.test(url.value.trim())) return "The link must start with http:// or https://.";
  return null;
});

function submit() {
  if (problem.value || startMs.value === null) return;
  emit("submit", {
    name: name.value.trim(),
    type: type.value || null,
    service: service.value.trim() || null,
    startTime: startMs.value,
    endTime: endMs.value,
    url: url.value.trim() || null,
    description: description.value.trim() || null,
    environment: environment.value.trim() || null,
    release: release.value.trim() || null,
    status: status.value === "none" ? null : status.value,
    repository: repository.value.trim() || null,
    commit: commit.value.trim() || null,
    ref: gitRef.value.trim() || null,
    // A marker made here says so; an edit keeps whatever created it.
    ...(props.marker ? {} : { source: "ui" }),
  });
}
</script>

<template>
  <UModal v-model:open="open" :title="marker ? `Edit “${marker.name}”` : 'New marker'" description="A marker shows on every time chart that covers it.">
    <template #body>
      <form :id="formId" class="flex flex-col gap-4" @submit.prevent="submit">
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-name">Name</label>
          <Input id="marker-name" v-model="name" maxlength="200" placeholder="Deploy api v42" />
        </div>
        <div class="flex gap-3">
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-type">Type</label>
            <USelect id="marker-type" v-model="type" :items="typeItems" />
          </div>
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-service">Service (optional)</label>
            <Input id="marker-service" v-model="service" maxlength="200" placeholder="All services" class="font-mono" />
          </div>
        </div>
        <div class="flex gap-3">
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-start">{{ isRange ? "Start" : "Time" }} ({{ zoneLabel() }})</label>
            <Input id="marker-start" v-model="start" type="datetime-local" step="1" class="font-mono tabular-nums" />
          </div>
          <div v-if="isRange" class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-end">End ({{ zoneLabel() }})</label>
            <Input id="marker-end" v-model="end" type="datetime-local" step="1" class="font-mono tabular-nums" />
          </div>
        </div>
        <label class="-mt-1 flex items-center gap-2 text-sm text-(--ui-text-highlighted)">
          <USwitch v-model="isRange" />
          It lasted a while (a range, such as an incident or a maintenance window)
        </label>
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-url">Link (optional)</label>
          <Input id="marker-url" v-model="url" maxlength="2000" placeholder="https://github.com/acme/api/releases/v42" />
        </div>
        <div class="flex gap-3">
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-environment">Environment</label>
            <Input id="marker-environment" v-model="environment" maxlength="100" placeholder="production" class="font-mono" />
          </div>
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-release">Release</label>
            <Input id="marker-release" v-model="release" maxlength="200" placeholder="v42" class="font-mono" />
          </div>
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-status">Status</label>
            <USelect id="marker-status" v-model="status" :items="statusItems" />
          </div>
        </div>
        <div class="flex gap-3">
          <div class="flex flex-[2] flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-repository">Repository</label>
            <Input id="marker-repository" v-model="repository" maxlength="500" placeholder="acme/api" class="font-mono" />
          </div>
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-commit">Commit</label>
            <Input id="marker-commit" v-model="commit" maxlength="100" placeholder="4f2a9c1" class="font-mono" />
          </div>
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-ref">Ref</label>
            <Input id="marker-ref" v-model="gitRef" maxlength="300" placeholder="main" class="font-mono" />
          </div>
        </div>
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="marker-description">Description (optional)</label>
          <UTextarea id="marker-description" v-model="description" :rows="3" :maxlength="5000" placeholder="What changed" />
        </div>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <p v-if="problem" class="mr-auto text-sm text-(--ui-text-muted)">{{ problem }}</p>
        <Button variant="secondary" @click="open = false">Cancel</Button>
        <Button type="submit" :form="formId" :loading="busy" :disabled="!!problem">{{ marker ? "Save" : "Create" }}</Button>
      </div>
    </template>
  </UModal>
</template>

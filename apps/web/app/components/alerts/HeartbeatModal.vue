<script setup lang="ts">
import DestinationPicker from "~/components/alerts/DestinationPicker.vue";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import type { Destination, Heartbeat, HeartbeatDraft } from "~/utils/alerts-types";

// Creates or edits a heartbeat monitor. Interval and grace are entered in minutes and stored in seconds.
const props = defineProps<{ heartbeat: Heartbeat | null; destinations: Destination[] | null; busy?: boolean }>();
const emit = defineEmits<{ submit: [draft: HeartbeatDraft] }>();
const open = defineModel<boolean>("open", { required: true });

const name = ref("");
const intervalMinutes = ref("60");
const graceMinutes = ref("5");
const enabled = ref(true);
const destinationIds = ref<string[]>([]);
const formId = "heartbeat-modal";

watch(open, (isOpen) => {
  if (!isOpen) return;
  const current = props.heartbeat;
  name.value = current?.name ?? "";
  intervalMinutes.value = String(current ? current.intervalSeconds / 60 : 60);
  graceMinutes.value = String(current ? current.graceSeconds / 60 : 5);
  enabled.value = current?.enabled ?? true;
  destinationIds.value = [...(current?.destinationIds ?? [])];
});

const interval = computed(() => Math.round(Number(intervalMinutes.value) * 60));
const grace = computed(() => Math.round(Number(graceMinutes.value) * 60));

const problem = computed(() => {
  if (!name.value.trim()) return "Give it a name.";
  if (!Number.isFinite(interval.value) || interval.value < 60) return "The interval must be at least 1 minute.";
  if (interval.value > 31 * 86_400) return "The interval can be at most 31 days.";
  if (!Number.isFinite(grace.value) || grace.value < 0 || grace.value > 7 * 86_400) return "Grace must be 0 to 7 days.";
  return null;
});

function submit() {
  if (problem.value) return;
  emit("submit", { name: name.value.trim(), intervalSeconds: interval.value, graceSeconds: grace.value, enabled: enabled.value, destinationIds: destinationIds.value });
}
</script>

<template>
  <UModal v-model:open="open" :title="heartbeat ? `Edit “${heartbeat.name}”` : 'New heartbeat'" description="A job pings its URL each time it runs. A missed ping opens an incident.">
    <template #body>
      <form :id="formId" class="flex flex-col gap-4" @submit.prevent="submit">
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)" for="heartbeat-name">Name</label>
          <Input id="heartbeat-name" v-model="name" maxlength="120" placeholder="Nightly backup" />
        </div>
        <div class="flex gap-3">
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="heartbeat-interval">Expected every (minutes)</label>
            <Input id="heartbeat-interval" v-model="intervalMinutes" type="number" min="1" step="1" />
          </div>
          <div class="flex flex-1 flex-col gap-1.5">
            <label class="text-xs font-medium text-(--ui-text-muted)" for="heartbeat-grace">Grace (minutes)</label>
            <Input id="heartbeat-grace" v-model="graceMinutes" type="number" min="0" step="1" />
          </div>
        </div>
        <p class="-mt-2 text-xs text-(--ui-text-muted)">It goes down when no ping arrives within the interval plus the grace.</p>
        <div class="flex flex-col gap-1.5">
          <label class="text-xs font-medium text-(--ui-text-muted)">Notify</label>
          <DestinationPicker v-model="destinationIds" :destinations="destinations" />
        </div>
        <label class="flex items-center gap-2 text-sm text-(--ui-text-highlighted)">
          <USwitch v-model="enabled" />
          Enabled
        </label>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <p v-if="problem" class="mr-auto text-sm text-(--ui-text-muted)">{{ problem }}</p>
        <Button variant="secondary" @click="open = false">Cancel</Button>
        <Button type="submit" :form="formId" :loading="busy" :disabled="!!problem">{{ heartbeat ? "Save" : "Create" }}</Button>
      </div>
    </template>
  </UModal>
</template>

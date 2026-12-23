<script setup lang="ts">
import { Button } from "~/components/ui/button";
import { useAlertsApi } from "~/composables/api/alerts";
import type { Incident } from "~/utils/alerts-types";
import { getApiError } from "~/utils/api-types";

// Acknowledge and resolve buttons for an open incident.
const props = defineProps<{ incident: Incident; size?: "xs" | "sm" }>();
const emit = defineEmits<{ changed: [incident: Incident] }>();

const api = useAlertsApi();
const toast = useToast();
const busy = ref<"ack" | "resolve" | null>(null);

async function act(kind: "ack" | "resolve") {
  busy.value = kind;
  try {
    const next = kind === "ack" ? await api.incidents.acknowledge(props.incident.id) : await api.incidents.resolve(props.incident.id);
    emit("changed", next);
    if (kind === "resolve") toast.add({ title: "Incident resolved", description: "If it is still breaching, it stays quiet until it is healthy once." });
  } catch (error) {
    toast.add({ title: getApiError("Loglane could not update the incident.", error).message, color: "error" });
  } finally {
    busy.value = null;
  }
}
</script>

<template>
  <div v-if="incident.status === 'open'" class="flex items-center gap-1.5">
    <Button v-if="!incident.acknowledgedAt" variant="secondary" :size="size ?? 'xs'" :loading="busy === 'ack'" @click.prevent.stop="act('ack')">Acknowledge</Button>
    <Button variant="secondary" :size="size ?? 'xs'" :loading="busy === 'resolve'" @click.prevent.stop="act('resolve')">Resolve</Button>
  </div>
</template>

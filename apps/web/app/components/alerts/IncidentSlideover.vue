<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import IncidentActions from "~/components/alerts/IncidentActions.vue";
import IncidentDetails from "~/components/alerts/IncidentDetails.vue";
import ResizableSlideover from "~/components/ResizableSlideover.vue";
import StatusText from "~/components/StatusText.vue";
import { useIncident } from "~/composables/useIncident";
import { type Incident, incidentStatusMeta, SEVERITY_META } from "~/utils/alerts-types";
import { ArrowExpand01Icon, BellIcon, Clock01Icon, HeartPulseIcon } from "~/utils/icons";
import { siblingIds } from "~/utils/panel-links";
const wp = useWorkspacePath();

// An incident opened from a list (the Alerts incidents, a rule's recent incidents) in the right-hand
// panel: its facts and timeline, acknowledge and resolve, back and forward through the list. `changed`
// hands an acknowledged or resolved incident back, so the list can update its row.
const props = defineProps<{ list: readonly Incident[] }>();
const emit = defineEmits<{ changed: [incident: Incident] }>();
const id = defineModel<string | null>("id", { required: true });

const open = computed({
  get: () => id.value !== null,
  set: (value: boolean) => {
    if (!value) id.value = null;
  },
});

const { incident, events, destinations, failed, sourceDeleted, sourceLink, reload } = useIncident(id);
// The listed copy names the panel while the latest one loads.
const listed = computed(() => props.list.find((item) => item.id === id.value) ?? null);
const shown = computed(() => (incident.value?.id === id.value ? incident.value : null));
const header = computed(() => shown.value ?? listed.value);

const fullPage = (incidentId: string) => wp(`/alerts/incidents/${encodeURIComponent(incidentId)}`);
const neighbours = computed(() => siblingIds(props.list, id.value, (item) => item.id));

async function changed(next: Incident) {
  incident.value = next;
  emit("changed", next);
  await reload();
}

function go(to: string) {
  id.value = null;
  void navigateTo(to);
}

const menu = computed<DropdownMenuItem[][]>(() => {
  const current = header.value;
  if (!current) return [];
  return [
    [
      { label: "Open full page", icon: ArrowExpand01Icon, onSelect: () => go(fullPage(current.id)) },
      ...(sourceLink.value
        ? [
            {
              label: current.sourceKind === "rule" ? "Open the rule" : "Open heartbeats",
              icon: current.sourceKind === "rule" ? BellIcon : HeartPulseIcon,
              onSelect: () => (sourceLink.value ? go(sourceLink.value) : undefined),
            },
          ]
        : []),
    ],
  ];
});
</script>

<template>
  <ResizableSlideover
    v-model:open="open"
    storage-key="incident"
    :title="header?.title ?? 'Incident'"
    :default-width="640"
    :can-previous="!!neighbours.previous"
    :can-next="!!neighbours.next"
    previous-label="Previous incident"
    next-label="Next incident"
    :share-path="id ? fullPage(id) : null"
    :menu="menu"
    @previous="id = neighbours.previous ?? id"
    @next="id = neighbours.next ?? id"
  >
    <template v-if="header" #subtitle>
      <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span v-if="header.groupLabel" class="font-mono">{{ header.groupLabel }}</span>
        <StatusText :meta="incidentStatusMeta(header)" />
        <StatusText :meta="SEVERITY_META[header.severity]" />
        <MetaItem :icon="Clock01Icon">Opened <Timestamp :date="header.openedAt" format="relative" action="Opened" /></MetaItem>
      </span>
    </template>
    <template v-if="shown" #actions>
      <IncidentActions :incident="shown" size="xs" @changed="changed" />
    </template>
    <p v-if="failed" class="border-b border-(--ui-border) bg-(--ui-error)/5 px-4 py-3 text-sm text-(--ui-error) sm:px-5">{{ failed }}</p>
    <IncidentDetails
      v-else
      :incident="shown"
      :events="events"
      :destinations="destinations"
      :source-deleted="sourceDeleted"
      :source-link="sourceLink"
      :cols="2"
    />
  </ResizableSlideover>
</template>

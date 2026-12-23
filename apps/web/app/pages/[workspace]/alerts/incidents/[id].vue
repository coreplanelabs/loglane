<script setup lang="ts">
import IncidentActions from "~/components/alerts/IncidentActions.vue";
import IncidentDetails from "~/components/alerts/IncidentDetails.vue";
import StatusText from "~/components/StatusText.vue";
import { useBreadcrumbLabel } from "~/composables/useBreadcrumbs";
import { useIncident } from "~/composables/useIncident";
import { type Incident, incidentLabel, incidentStatusMeta, SEVERITY_META } from "~/utils/alerts-types";
import { Clock01Icon } from "~/utils/icons";

definePageMeta({ layout: "app", middleware: ["auth"] });

const route = useRoute();
const id = computed(() => String(route.params.id));

// The same incident and body as the incident panel that the incident lists open.
const { incident, events, destinations, failed, sourceDeleted, sourceLink, reload } = useIncident(id);

useSeoMeta({ title: () => `${incident.value?.title ?? "Incident"} · Incidents · Loglane` });
// Alerts › Incidents › Checkout errors · Dec 7, 13:36
useBreadcrumbLabel(() => (incident.value ? incidentLabel(incident.value) : null));

async function changed(next: Incident) {
  incident.value = next;
  await reload();
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <p v-if="failed" class="border-y border-(--ui-border) bg-(--ui-error)/5 px-3 py-3 text-sm text-(--ui-error) sm:px-6">{{ failed }}</p>
    <template v-else>
      <div v-if="!incident" class="flex flex-col gap-2 border-b border-(--ui-border) px-3 pt-5 pb-4 sm:px-6">
        <USkeleton class="h-6 w-72" />
        <USkeleton class="h-4 w-48" />
      </div>
      <PageHeader v-else :title="incident.title" :description="incident.groupLabel ?? undefined" bordered>
        <template #meta>
          <StatusText :meta="incidentStatusMeta(incident)" />
          <StatusText :meta="SEVERITY_META[incident.severity]" />
          <MetaItem :icon="Clock01Icon">Opened <Timestamp :date="incident.openedAt" format="relative" action="Opened" /></MetaItem>
        </template>
        <template #actions>
          <IncidentActions :incident="incident" size="sm" @changed="changed" />
        </template>
      </PageHeader>
      <IncidentDetails :incident="incident" :events="events" :destinations="destinations" :source-deleted="sourceDeleted" :source-link="sourceLink" />
    </template>
  </div>
</template>

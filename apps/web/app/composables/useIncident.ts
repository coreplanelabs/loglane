import type { Ref } from "vue";
import { useAlertsApi } from "~/composables/api/alerts";
import type { Destination, Incident, IncidentEvent } from "~/utils/alerts-types";
import { getApiError } from "~/utils/api-types";

// One incident with its timeline, for the incident page and the incident panel. `id` null shows nothing.
// The destinations name the "Notified …" events; without them the timeline says what the event recorded.
export function useIncident(id: Ref<string | null>) {
  const api = useAlertsApi();
  const wp = useWorkspacePath();
  const incident = ref<Incident | null>(null);
  const events = ref<IncidentEvent[]>([]);
  const destinations = ref<Map<string, Destination>>(new Map());
  const failed = ref<string | null>(null);
  // Set when the incident's rule has since been deleted: the incident stays as history, without a link.
  const sourceDeleted = ref(false);
  let sequence = 0;
  let destinationsLoaded = false;

  async function load() {
    const current = id.value;
    const run = ++sequence;
    if (!current) return;
    if (incident.value?.id !== current) {
      incident.value = null;
      events.value = [];
      sourceDeleted.value = false;
    }
    failed.value = null;
    try {
      const result = await api.incidents.get(current);
      if (run !== sequence) return;
      incident.value = result.incident;
      events.value = result.events;
      if (result.incident.sourceKind === "rule" && !sourceDeleted.value) {
        await api.rules.get(result.incident.sourceId).catch((error) => {
          if (run === sequence && getApiError("", error).status === 404) sourceDeleted.value = true;
        });
      }
    } catch (error) {
      if (run === sequence) failed.value = getApiError("Loglane could not load the incident.", error).message;
    }
  }

  async function loadDestinations() {
    if (destinationsLoaded) return;
    destinationsLoaded = true;
    try {
      const { destinations: list } = await api.destinations.list();
      destinations.value = new Map(list.map((d) => [d.id, d]));
    } catch {
      destinationsLoaded = false;
    }
  }

  watch(
    id,
    (next) => {
      if (!import.meta.client || !next) return;
      void load();
      void loadDestinations();
    },
    { immediate: true },
  );

  const sourceLink = computed(() => {
    const value = incident.value;
    if (!value || sourceDeleted.value) return null;
    return wp(value.sourceKind === "rule" ? `/settings/alert-rules/${value.sourceId}` : "/settings/heartbeats");
  });

  return { incident, events, destinations, failed, sourceDeleted, sourceLink, reload: load };
}

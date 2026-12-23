import { apiFetch, useWorkspaceUrl } from "~/composables/useApi";
import type {
  AlertPreview,
  AlertRule,
  Destination,
  DestinationEdit,
  DestinationInput,
  DestinationTestResult,
  EmailCapability,
  Heartbeat,
  HeartbeatDraft,
  Incident,
  IncidentEvent,
  IncidentStatus,
  RuleDraft,
} from "~/utils/alerts-types";

const id = (value: string) => encodeURIComponent(value);

// The alerts API: rules, incidents, notification destinations and heartbeat monitors.
export function useAlertsApi() {
  const ws = useWorkspaceUrl();
  const a = (rest: string) => ws("alerts", rest);
  return {
    rules: {
      list: () => apiFetch<{ rules: AlertRule[] }>(a("/rules")).then((r) => r.rules),
      get: (ruleId: string) => apiFetch<AlertRule>(a(`/rules/${id(ruleId)}`)),
      create: (body: RuleDraft) => apiFetch<AlertRule>(a("/rules"), { method: "POST", body }),
      update: (ruleId: string, body: Partial<RuleDraft> & { version: number }) => apiFetch<AlertRule>(a(`/rules/${id(ruleId)}`), { method: "PATCH", body }),
      remove: (ruleId: string) => apiFetch<{ ok: true }>(a(`/rules/${id(ruleId)}`), { method: "DELETE" }),
      preview: (body: Pick<RuleDraft, "query" | "comparator" | "threshold" | "windowMinutes" | "noData">) => apiFetch<AlertPreview>(a("/rules/preview"), { method: "POST", body }),
    },
    incidents: {
      list: (params: { status?: IncidentStatus; sourceKind?: "rule" | "heartbeat"; sourceId?: string; limit?: number } = {}) => {
        const query: Record<string, string> = {};
        for (const [key, value] of Object.entries(params)) if (value !== undefined) query[key] = String(value);
        return apiFetch<{ incidents: Incident[] }>(a("/incidents"), { query }).then((r) => r.incidents);
      },
      get: (incidentId: string) => apiFetch<{ incident: Incident; events: IncidentEvent[] }>(a(`/incidents/${id(incidentId)}`)),
      acknowledge: (incidentId: string) => apiFetch<Incident>(a(`/incidents/${id(incidentId)}/acknowledge`), { method: "POST" }),
      resolve: (incidentId: string) => apiFetch<Incident>(a(`/incidents/${id(incidentId)}/resolve`), { method: "POST" }),
    },
    destinations: {
      list: () => apiFetch<{ destinations: Destination[]; email: EmailCapability }>(a("/destinations")),
      create: (body: DestinationInput) => apiFetch<{ destination: Destination; signingSecret: string | null }>(a("/destinations"), { method: "POST", body }),
      update: (destinationId: string, body: DestinationEdit) => apiFetch<Destination>(a(`/destinations/${id(destinationId)}`), { method: "PATCH", body }),
      remove: (destinationId: string) => apiFetch<{ ok: true }>(a(`/destinations/${id(destinationId)}`), { method: "DELETE" }),
      test: (destinationId: string) => apiFetch<DestinationTestResult>(a(`/destinations/${id(destinationId)}/test`), { method: "POST" }),
    },
    heartbeats: {
      list: () => apiFetch<{ heartbeats: Heartbeat[] }>(a("/heartbeats")).then((r) => r.heartbeats),
      create: (body: HeartbeatDraft) => apiFetch<Heartbeat>(a("/heartbeats"), { method: "POST", body }),
      update: (heartbeatId: string, body: Partial<HeartbeatDraft> & { version: number }) => apiFetch<Heartbeat>(a(`/heartbeats/${id(heartbeatId)}`), { method: "PATCH", body }),
      remove: (heartbeatId: string) => apiFetch<{ ok: true }>(a(`/heartbeats/${id(heartbeatId)}`), { method: "DELETE" }),
    },
  };
}

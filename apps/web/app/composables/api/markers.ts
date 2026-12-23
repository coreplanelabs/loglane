import { apiFetch, useWorkspaceUrl } from "~/composables/useApi";
import type { Marker, MarkerInput, MarkerListParams } from "~/utils/markers-types";

// The markers API: deploys, releases, incidents and other moments drawn on the time charts.
export function useMarkersApi() {
  const ws = useWorkspaceUrl();
  return {
    list: (params: MarkerListParams) => {
      const query: Record<string, string> = {};
      for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") query[key] = String(value);
      return apiFetch<{ markers: Marker[] }>(ws("markers"), { query }).then((response) => response.markers);
    },
    get: (id: string) => apiFetch<{ marker: Marker }>(ws("markers", `/${encodeURIComponent(id)}`)).then((response) => response.marker),
    // The marker before this one for the same service and environment, or null.
    previous: (id: string) => apiFetch<{ marker: Marker | null }>(ws("markers", `/${encodeURIComponent(id)}/previous`)).then((response) => response.marker),
    create: (body: MarkerInput) => apiFetch<{ marker: Marker }>(ws("markers"), { method: "POST", body }).then((response) => response.marker),
    update: (id: string, body: Partial<MarkerInput> & { version: number }) =>
      apiFetch<{ marker: Marker }>(ws("markers", `/${encodeURIComponent(id)}`), { method: "PATCH", body }).then((response) => response.marker),
    remove: (id: string) => apiFetch<void>(ws("markers", `/${encodeURIComponent(id)}`), { method: "DELETE" }),
  };
}

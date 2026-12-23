import { apiFetch, useWorkspaceUrl } from "~/composables/useApi";
import type { Issue, IssueListParams, IssuePage, IssueStatus } from "~/utils/issues-types";

// The issues API: errors grouped by fingerprint at ingest.
export function useIssuesApi() {
  const ws = useWorkspaceUrl();
  return {
    list: (params: IssueListParams = {}) => {
      const query: Record<string, string> = {};
      for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") query[key] = String(value);
      return apiFetch<IssuePage>(ws("issues"), { query });
    },
    get: (id: string) => apiFetch<Issue>(ws("issues", `/${encodeURIComponent(id)}`)),
    services: () => apiFetch<{ services: string[] }>(ws("issues", "/services")).then((response) => response.services),
    setStatus: (id: string, body: { version: number; status: IssueStatus }) => apiFetch<Issue>(ws("issues", `/${encodeURIComponent(id)}`), { method: "PATCH", body }),
  };
}

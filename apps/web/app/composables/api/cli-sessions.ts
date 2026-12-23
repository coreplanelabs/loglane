import { apiFetch } from "~/composables/useApi";

export type CliSessionStatus = "pending" | "approved" | "denied" | "expired";

export interface CliSession {
  userCode: string;
  clientName: string;
  createdAt: number;
  expiresAt: number;
  status: CliSessionStatus;
}

const code = (value: string) => encodeURIComponent(value);

// The browser half of `loglane login`: look up the code the terminal showed, then approve or deny it.
export function useCliSessionsApi() {
  return {
    get: (userCode: string) => apiFetch<CliSession>(`/api/v1/cli/sessions/${code(userCode)}`),
    approve: (userCode: string, workspaceId: string, name?: string) =>
      apiFetch<{ ok: true }>(`/api/v1/cli/sessions/${code(userCode)}/approve`, { method: "POST", body: name ? { workspaceId, name } : { workspaceId } }),
    deny: (userCode: string) => apiFetch<{ ok: true }>(`/api/v1/cli/sessions/${code(userCode)}/deny`, { method: "POST", body: {} }),
  };
}

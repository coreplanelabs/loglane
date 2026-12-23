import { apiFetch, useWorkspaceUrl } from "~/composables/useApi";
import type { CreateSnapshot, PublicSnapshot, Snapshot, SnapshotVisibility } from "~/utils/snapshots-types";

// The owner's side: needs a session.
export function useSnapshotsApi() {
  const ws = useWorkspaceUrl();
  return {
    list: () => apiFetch<{ snapshots: Snapshot[] }>(ws("snapshots")).then((response) => response.snapshots),
    create: (body: CreateSnapshot) => apiFetch<Snapshot>(ws("snapshots"), { method: "POST", body }),
    update: (id: string, body: { title?: string; description?: string | null; visibility?: SnapshotVisibility; expiresAt?: number | null }) =>
      apiFetch<Snapshot>(ws("snapshots", `/${encodeURIComponent(id)}`), { method: "PATCH", body }),
    remove: (id: string) => apiFetch<{ ok: true }>(ws("snapshots", `/${encodeURIComponent(id)}`), { method: "DELETE" }),
  };
}

// The public side: plain $fetch without apiFetch's redirect to /login. It sends the cookie, so a member
// opens a members-only snapshot and gets the query back; a 401 asks the page to offer sign-in.
export function usePublicSnapshotApi() {
  return { get: (token: string) => $fetch<PublicSnapshot>(`/api/public/snapshots/${encodeURIComponent(token)}`, { credentials: "same-origin" }) };
}

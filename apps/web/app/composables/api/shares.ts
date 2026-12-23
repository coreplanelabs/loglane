import { apiFetch, useWorkspaceUrl } from "~/composables/useApi";
import { getApiError } from "~/utils/api-types";
import type { PublicShare, Share } from "~/utils/shares-types";
import type { TelemetryCalculation } from "~/utils/telemetry/results";

// The owner's side: needs a session, like the rest of the dashboard page.
export function useSharesApi() {
  const ws = useWorkspaceUrl();
  const sharesPath = (dashboardId: string) => ws("dashboards", `/${encodeURIComponent(dashboardId)}/shares`);
  return {
    list: (dashboardId: string) => apiFetch<{ shares: Share[] }>(sharesPath(dashboardId)).then((response) => response.shares),
    create: (dashboardId: string, body: { widgetId?: string | null; expiresAt?: number | null }) => apiFetch<Share>(sharesPath(dashboardId), { method: "POST", body }),
    setExpiry: (dashboardId: string, shareId: string, expiresAt: number | null) =>
      apiFetch<Share>(`${sharesPath(dashboardId)}/${encodeURIComponent(shareId)}`, { method: "PATCH", body: { expiresAt } }),
    rotate: (dashboardId: string, shareId: string) => apiFetch<Share>(`${sharesPath(dashboardId)}/${encodeURIComponent(shareId)}/rotate`, { method: "POST" }),
    revoke: (dashboardId: string, shareId: string) => apiFetch<{ ok: true }>(`${sharesPath(dashboardId)}/${encodeURIComponent(shareId)}`, { method: "DELETE" }),
  };
}

// The public side: plain $fetch, without the session cookie and without apiFetch's redirect to /login,
// so a shared page never asks anyone to sign in.
export function usePublicShareApi() {
  const base = (token: string) => `/api/public/shares/${encodeURIComponent(token)}`;
  return {
    get: (token: string) => $fetch<PublicShare>(base(token), { credentials: "omit" }),
    widgetData: (token: string, widgetId: string, last: string) =>
      $fetch<{ calculations: TelemetryCalculation[]; from: number; to: number }>(`${base(token)}/widgets/${encodeURIComponent(widgetId)}/data`, {
        query: { last },
        credentials: "omit",
      }),
  };
}

// The one live link of a dashboard (widgetId null) or of a widget, for the share and embed dialogs.
export function useShareLink(target: () => { dashboardId: string; widgetId: string | null }) {
  const api = useSharesApi();
  const toast = useToast();
  const share = ref<Share | null>(null);
  const loading = ref(false);
  const busy = ref(false);
  const error = ref<string | null>(null);

  async function load() {
    const { dashboardId, widgetId } = target();
    loading.value = true;
    try {
      share.value = (await api.list(dashboardId)).find((entry) => entry.widgetId === widgetId) ?? null;
      error.value = null;
    } catch (err) {
      error.value = getApiError("Loglane could not load the link.", err).message;
    } finally {
      loading.value = false;
    }
  }

  async function act(task: () => Promise<void>, fallback: string) {
    busy.value = true;
    try {
      await task();
      return true;
    } catch (err) {
      toast.add({ title: getApiError(fallback, err).message, color: "error" });
      return false;
    } finally {
      busy.value = false;
    }
  }

  const create = (expiresAt: number | null) =>
    act(async () => {
      const { dashboardId, widgetId } = target();
      share.value = await api.create(dashboardId, { widgetId, expiresAt });
    }, "Loglane could not create the link.");
  const rotate = () =>
    act(async () => {
      if (share.value) share.value = await api.rotate(share.value.dashboardId, share.value.id);
    }, "Loglane could not replace the link.");
  const revoke = () =>
    act(async () => {
      if (share.value) await api.revoke(share.value.dashboardId, share.value.id);
      share.value = null;
    }, "Loglane could not disable the link.");
  const setExpiry = (expiresAt: number | null) =>
    act(async () => {
      if (share.value) share.value = await api.setExpiry(share.value.dashboardId, share.value.id, expiresAt);
    }, "Loglane could not change the expiry.");

  return { share, loading, busy, error, load, create, rotate, revoke, setExpiry };
}

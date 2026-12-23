import { apiFetch, useWorkspaceUrl } from "~/composables/useApi";
import type { Dataset, DatasetDraft, RulesPreview } from "~/utils/datasets-types";

export function useDatasetsApi() {
  const ws = useWorkspaceUrl();
  const path = (slug: string) => ws("datasets", `/${encodeURIComponent(slug)}`);
  return {
    list: () => apiFetch<{ datasets: Dataset[]; autoCreateLimit: number }>(ws("datasets")),
    get: (slug: string) => apiFetch<Dataset>(path(slug)),
    create: (body: { slug: string } & Partial<DatasetDraft>) => apiFetch<Dataset>(ws("datasets"), { method: "POST", body }),
    update: (slug: string, body: { version: number } & Partial<DatasetDraft>) => apiFetch<Dataset>(path(slug), { method: "PATCH", body }),
    remove: (slug: string) => apiFetch<{ ok: true }>(path(slug), { method: "DELETE" }),
    test: (slug: string, body: { event: Record<string, unknown>; settings?: Omit<DatasetDraft, "description"> }) =>
      apiFetch<RulesPreview>(`${path(slug)}/test`, { method: "POST", body }),
  };
}

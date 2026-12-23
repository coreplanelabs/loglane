import { useApi } from "~/composables/useApi";
import { useWorkspace } from "~/composables/useWorkspace";
import { createLimiter } from "~/utils/dashboards";
import { DASHBOARD_TEMPLATES, type DashboardTemplate } from "~/utils/telemetry/dashboard-templates";
import { comparedKeys, RECOMMENDATION_WINDOW_MS, recommendTemplates, SPANS_ONLY, type SpanFacts } from "~/utils/telemetry/template-recommendations";

// The templates the dashboards page offers first, from the workspace's spans over the last week
// (utils/telemetry/template-recommendations.ts). Reading them takes a dozen small lookups, so the pick is kept
// in the browser for a day per workspace. `templates` is null until it is known; if the lookups fail, the
// default picks are offered.
const KEPT_MS = 86_400_000;
const storageKey = (workspaceId: string) => `loglane:recommended-templates:${workspaceId}`;
const VALUES_LIMIT = 1000;

function kept(workspaceId: string): DashboardTemplate[] | null {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(workspaceId)) ?? "null") as { at: number; ids: string[] } | null;
    if (!stored || Date.now() - stored.at > KEPT_MS) return null;
    const templates = stored.ids.flatMap((id) => DASHBOARD_TEMPLATES.find((template) => template.id === id) ?? []);
    return templates.length ? templates : null;
  } catch {
    return null;
  }
}

function keep(workspaceId: string, templates: DashboardTemplate[]) {
  try {
    localStorage.setItem(storageKey(workspaceId), JSON.stringify({ at: Date.now(), ids: templates.map((template) => template.id) }));
  } catch {
    // Storage full or blocked: the pick is read again next time.
  }
}

export function useTemplateRecommendations() {
  const api = useApi();
  const { id } = useWorkspace();
  const templates = ref<DashboardTemplate[] | null>(null);

  async function facts(): Promise<SpanFacts | null> {
    const now = Date.now();
    const timeframe = { from: now - RECOMMENDATION_WINDOW_MS, to: now };
    const filters = [SPANS_ONLY];
    const keyItems = await api.telemetry.keys({ timeframe, filters, limit: 1000 });
    if (!keyItems.length) return null;
    const keys = new Set(keyItems.map((item) => item.key));
    const limit = createLimiter(4);
    const entries = await Promise.all(
      comparedKeys(keys).map((key) =>
        limit(() => api.telemetry.values({ timeframe, filters, key, type: "string", limit: VALUES_LIMIT }))
          .then((items) => [key, items.map((item) => ({ value: String(item.value), count: item.count }))] as const)
          .catch(() => [key, []] as const),
      ),
    );
    return { keys, values: new Map(entries.map(([key, values]) => [key, [...values]])) };
  }

  watch(
    id,
    async (workspaceId) => {
      templates.value = null;
      if (!workspaceId) return;
      const stored = kept(workspaceId);
      if (stored) {
        templates.value = stored;
        return;
      }
      let read: SpanFacts | null = null;
      let failed = false;
      try {
        read = await facts();
      } catch {
        failed = true;
      }
      if (id.value !== workspaceId) return;
      templates.value = recommendTemplates(read);
      // A failed read is tried again on the next visit; a workspace with no spans yet keeps the defaults a day.
      if (!failed) keep(workspaceId, templates.value);
    },
    { immediate: true },
  );

  return { templates };
}

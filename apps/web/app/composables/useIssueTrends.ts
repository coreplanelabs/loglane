import { useApi } from "~/composables/useApi";
import { ISSUE_ID_ATTRIBUTE } from "~/utils/issues-types";
import { buildQueryRequest, defaultExplorerQuery } from "~/utils/telemetry/query";

// How often each listed issue happened over the last day, for its row's sparkline: one count query grouped by
// issue id and filtered to the issues on screen, so a page of the list costs one request however long it is.
// An issue missing from the result had no occurrence in the window: its line is flat.
export const ISSUE_TREND_MS = 86_400_000;

export function useIssueTrends(ids: () => string[]) {
  const api = useApi();
  const trends = ref(new Map<string, number[]>());
  let requestId = 0;

  watch(
    () => [...ids()].sort().join(","),
    async (joined) => {
      const id = ++requestId;
      if (!joined) {
        trends.value = new Map();
        return;
      }
      const listed = joined.split(",");
      const query = {
        ...defaultExplorerQuery(),
        range: { kind: "relative" as const, ms: ISSUE_TREND_MS },
        calculations: [{ operator: "count" as const }],
        filters: [{ key: ISSUE_ID_ATTRIBUTE, type: "string" as const, operation: "in" as const, value: joined }],
        groupBys: [{ value: ISSUE_ID_ATTRIBUTE, type: "string" as const }],
        limit: listed.length,
      };
      try {
        const result = await api.telemetry.query(buildQueryRequest(query, { now: Date.now() }));
        if (id !== requestId) return;
        const series = result.calculations?.[0]?.series ?? [];
        const next = new Map<string, number[]>(listed.map((issue) => [issue, series.map(() => 0)]));
        series.forEach((point, index) => {
          for (const entry of point.data) {
            const issue = String(entry.groups.find((group) => group.key === ISSUE_ID_ATTRIBUTE)?.value ?? "");
            const line = next.get(issue);
            if (line) line[index] = entry.value;
          }
        });
        trends.value = next;
      } catch {
        if (id === requestId) trends.value = new Map();
      }
    },
    { immediate: true },
  );

  return { trends };
}

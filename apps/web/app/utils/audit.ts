import type { ExplorerQuery } from "~/utils/telemetry/query";

// Loglane's record of every action in the workspace (packages/internal-events). It is kept apart from the
// telemetry: the datasets list leaves it out and a query over every dataset excludes it, so it is read by naming it.
export const AUDIT_DATASET = "loglane-audit";

export function auditTrailQuery(): ExplorerQuery {
  return {
    view: "events",
    range: { kind: "relative", ms: 86_400_000 },
    datasets: [AUDIT_DATASET],
    calculations: [],
    filters: [],
    filterCombination: "and",
    groupBys: [],
  };
}

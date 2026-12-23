import { sameExplorerQuery } from "~/utils/telemetry/query";
import type { SavedQuery } from "~/utils/api-types";

// Saved query names are unique ignoring case. A copy's name: "X (copy)", then "X (copy 2)", "X (copy 3)"…
export function copyName(name: string, taken: Iterable<string>): string {
  const names = new Set([...taken].map((entry) => entry.toLowerCase()));
  const base = name.replace(/ \(copy(?: \d+)?\)$/, "");
  for (let n = 1; ; n += 1) {
    const candidate = `${base} (copy${n === 1 ? "" : ` ${n}`})`.slice(0, 120);
    if (!names.has(candidate.toLowerCase())) return candidate;
  }
}

// The saved query the explorer is on: the one it opened (`?saved=`), else one that holds exactly this query.
export function matchingSavedQuery(queries: SavedQuery[], query: unknown): SavedQuery | undefined {
  return queries.find((saved) => sameExplorerQuery(saved.query, query));
}

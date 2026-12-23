import { FAST_PATH_RETENTION_MS } from "@loglane/receptors/processor/fast-path";
import { havingIndex, orderIndex, waeCalculationColumn } from "./aggregates";
import { resolveKey, waeColumn, waeHolds } from "./fields";
import { waeSupportsFilters } from "./filters";
import type { Calculation, Engine, FilterNode, GroupBy, Having, Needle, OrderBy, Timeframe, ValueType } from "@loglane/telemetry/query";

// `earliestMs`: the oldest event the lake still holds when retention runs. Analytics Engine keeps three
// months whatever the retention, so its queries start no earlier than that (see waeWhere), and a window
// that reaches past it reads Analytics Engine from there on.
export type Scope = { filters?: FilterNode[]; needle?: Needle; timeframe: Timeframe; earliestMs?: number; now?: number };

// A day's margin, so a window that starts right at the three-month edge does not read points about to go.
const REACH_MARGIN_MS = 24 * 60 * 60 * 1000;

// The start of the window Analytics Engine is asked about: the requested start, or the retention floor
// when that is later.
export function waeWindowStart(scope: Pick<Scope, "timeframe" | "earliestMs">): number {
  return Math.max(scope.timeframe.from, scope.earliestMs ?? 0);
}

// Whether Analytics Engine still holds the whole window (from the retention floor on).
export function waeReaches(scope: Pick<Scope, "timeframe" | "earliestMs" | "now">): boolean {
  return waeWindowStart(scope) >= (scope.now ?? Date.now()) - FAST_PATH_RETENTION_MS + REACH_MARGIN_MS;
}

// Analytics Engine answers only what it holds with the lake's meaning: columns from its map that held
// their value over the whole window, filters it evaluates the same way, no full-text needle, and a window
// inside its three months. Anything else, and every row-level read, goes to the lake.
function scopeFitsWae(scope: Scope): boolean {
  if (scope.needle) return false;
  if (!waeReaches(scope)) return false;
  return waeSupportsFilters(scope.filters, waeWindowStart(scope));
}

// Analytics Engine runs one query per calculation, and the ordering calculation selects the
// groups. A having on any other calculation needs every calculation in one query, as on the lake.
export function engineForCalculations(scope: Scope & { calculations: Calculation[]; groupBys?: GroupBy[]; havings?: Having[]; orderBy?: OrderBy }): Engine {
  if (!scopeFitsWae(scope)) return "lake";
  const from = waeWindowStart(scope);
  for (const calculation of scope.calculations) {
    const column = waeCalculationColumn(calculation);
    if (column === undefined || (column !== null && !waeHolds(column, from))) return "lake";
  }
  const order = orderIndex(scope.orderBy, scope.calculations);
  if ((scope.havings ?? []).some((having) => havingIndex(having, scope.calculations) !== order)) return "lake";
  if ((scope.groupBys ?? []).some((groupBy) => !waeHolds(waeColumn(resolveKey(groupBy.value, groupBy.type)), from))) return "lake";
  return "fast-path";
}

export function engineForCountSeries(scope: Scope): Engine {
  return scopeFitsWae(scope) ? "fast-path" : "lake";
}

export function engineForValues(scope: Scope & { key: string; type: ValueType }): Engine {
  if (!scopeFitsWae(scope)) return "lake";
  return waeHolds(waeColumn(resolveKey(scope.key, scope.type)), waeWindowStart(scope)) ? "fast-path" : "lake";
}

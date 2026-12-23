import type { CatalogService } from "~/utils/telemetry/catalog/builders";
import { DASHBOARD_TEMPLATES, type DashboardTemplate, FEATURED_TEMPLATES } from "~/utils/telemetry/dashboard-templates";
import type { Filter } from "~/utils/telemetry/query";
import { QUERY_CATALOG } from "~/utils/telemetry/query-catalog";

// Which templates a workspace is offered first: Overview, then the services its own spans call most, then the
// default picks (FEATURED_TEMPLATES) for any place left, so a workspace with no spans yet sees the defaults.
//
// One query per service would be hundreds of queries, so the workspace's spans are read once per field the
// services' filters look at: the keys its spans carry (for `exists`) and the most common values of each
// compared field, with how many spans have each. Every service's filters are then checked against those.

export const RECOMMENDED_TEMPLATES = 4;
export const RECOMMENDATION_WINDOW_MS = 7 * 86_400_000;
// The requests are scoped to spans, so a filter asking for spans always holds.
export const SPANS_ONLY: Filter = { key: "$metadata.type", type: "string", operation: "eq", value: "span" };

export interface SpanFacts {
  // The attribute keys the workspace's spans carry.
  keys: Set<string>;
  // Per compared field, its most common values and how many spans have each.
  values: Map<string, Array<{ value: string; count: number }>>;
}

const isSpansOnly = (filter: Filter) => filter.key === SPANS_ONLY.key && filter.operation === "eq" && filter.value === SPANS_ONLY.value;
// Fields Loglane derives ($span.*) or fills on every event ($metadata.*) are not in the keys list, but can be read.
const isDerived = (key: string) => key.startsWith("$");

// The fields whose values the services compare against, and that the workspace's spans have.
export function comparedKeys(keys: Set<string>, services: CatalogService[] = QUERY_CATALOG): string[] {
  const compared = new Set<string>();
  for (const service of services)
    for (const filter of service.base ?? []) {
      if (filter.operation === "exists" || isSpansOnly(filter)) continue;
      if (isDerived(filter.key) || keys.has(filter.key)) compared.add(filter.key);
    }
  return [...compared].sort();
}

// The same tests as the query engine's filters: exact and case-sensitive, `in` a comma-separated list.
function holds(filter: Filter, value: string): boolean {
  const wanted = filter.value ?? "";
  switch (filter.operation) {
    case "eq":
      return value === wanted;
    case "in":
      return wanted.split(",").some((item) => item.trim() === value);
    case "starts_with":
      return value.startsWith(wanted);
    case "ends_with":
      return value.endsWith(wanted);
    case "includes":
      return value.includes(wanted);
    default:
      return false;
  }
}

// How many spans a filter keeps: Infinity when it narrows nothing we can count (a key that exists, spans
// only), null when no span passes it.
function spansKept(filter: Filter, facts: SpanFacts): number | null {
  if (isSpansOnly(filter)) return Number.POSITIVE_INFINITY;
  if (filter.operation === "exists") return facts.keys.has(filter.key) || isDerived(filter.key) ? Number.POSITIVE_INFINITY : null;
  const kept = (facts.values.get(filter.key) ?? []).filter((entry) => holds(filter, entry.value)).reduce((sum, entry) => sum + entry.count, 0);
  return kept > 0 ? kept : null;
}

// A service's weight in the workspace: every filter must keep spans, and the narrowest one says how many.
// Each filter is checked on its own, so this is an estimate, which is all a ranking needs. A service picked
// out only by keys that exist weighs 0: it matches, after every service that could be counted.
export function serviceWeight(service: CatalogService, facts: SpanFacts): number | null {
  const base = service.base ?? [];
  if (!base.some((filter) => !isSpansOnly(filter))) return null;
  let narrowest = Number.POSITIVE_INFINITY;
  for (const filter of base) {
    const kept = spansKept(filter, facts);
    if (kept === null) return null;
    narrowest = Math.min(narrowest, kept);
  }
  return Number.isFinite(narrowest) ? narrowest : 0;
}

// Overview, then the heaviest services, then the defaults, RECOMMENDED_TEMPLATES in all.
export function recommendTemplates(facts: SpanFacts | null, templates: DashboardTemplate[] = DASHBOARD_TEMPLATES, services: CatalogService[] = QUERY_CATALOG): DashboardTemplate[] {
  const byId = new Map(templates.map((template) => [template.id, template]));
  const weighed = facts
    ? services
        .flatMap((service) => {
          const weight = service.id === "general" ? null : serviceWeight(service, facts);
          return weight === null ? [] : [{ id: service.id, weight }];
        })
        .sort((a, b) => b.weight - a.weight)
    : [];
  const picked: DashboardTemplate[] = [];
  for (const id of ["general", ...weighed.map((entry) => entry.id), ...FEATURED_TEMPLATES.map((template) => template.id)]) {
    const template = byId.get(id);
    if (template && !picked.includes(template)) picked.push(template);
    if (picked.length === RECOMMENDED_TEMPLATES) break;
  }
  return picked;
}

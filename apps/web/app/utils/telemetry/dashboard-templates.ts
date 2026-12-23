import type { WidgetDraft, WidgetType, WidgetWidth } from "~/utils/api-types";
import { count, ERRORS, p95, SPANS, suggestion } from "./catalog/builders";
import { canPinToDashboard, DEFAULT_RANGE } from "./query";
import { type CatalogService, QUERY_CATALOG, searchCatalog } from "./query-catalog";
import type { SuggestedQuery } from "./suggested-queries";

// A dashboard template for every service in the query catalog: three big numbers for the service's spans
// (how many, how many failed, their p95), then its suggested queries as widgets, each drawn the way its card
// sketches it. Adding one saves it as an ordinary dashboard, with its own copy of every query.

export type DashboardTemplate = Pick<CatalogService, "id" | "name" | "group" | "logo" | "darkLogo" | "icon" | "keywords"> & {
  description: string;
  widgets: WidgetDraft[];
};

// A dashboard runs every widget's query on each load, so a template keeps the first queries of a service: its
// own, then the shared ones (heatmap, errors, slow spans) until the cap.
export const TEMPLATE_QUERY_WIDGETS = 16;

// The templates the dashboards page shows before See all.
export const FEATURED_TEMPLATE_IDS = ["general", "cloudflare-workers", "lambda", "vercel"] as const;

const widget = (title: string, query: WidgetDraft["query"], type: WidgetType, width: WidgetWidth): WidgetDraft => ({ title: title.slice(0, 120), query, type, width });

// How a suggestion draws on a dashboard: a list for the views that are not calculations, a full-width heatmap,
// bars over time for counts (errors, status codes), lines for trends, bars or a table for what is ranked by group.
export function widgetFor(suggested: Pick<SuggestedQuery, "title" | "sketch" | "query">): WidgetDraft | null {
  const query = suggested.query(DEFAULT_RANGE);
  if (!canPinToDashboard(query)) return null;
  if (query.view !== "calculations") return widget(suggested.title, query, "list", 12);
  const grouped = query.groupBys.length > 0;
  if (suggested.sketch === "heatmap") return widget(suggested.title, query, "heatmap", 12);
  if (suggested.sketch === "spikes" || suggested.sketch === "stacked") return widget(suggested.title, query, "stacked", 6);
  if (suggested.sketch === "lines") return widget(suggested.title, query, "timeseries", 6);
  if (suggested.sketch === "ranked") return widget(suggested.title, query, grouped ? "bar" : "timeseries", 6);
  return widget(suggested.title, query, grouped ? "table" : "timeseries", 6);
}

// The big numbers: only for a service whose spans a filter picks out (the overview counts everything already).
function headline(service: CatalogService): WidgetDraft[] {
  const base = service.base ?? [];
  if (!base.some((filter) => JSON.stringify(filter) !== JSON.stringify(SPANS))) return [];
  const number = (id: string, title: string, filters: typeof base, calculation: typeof count) =>
    widget(title, suggestion(service.id, { id, title, description: title, filters, calculations: [calculation] }).query(DEFAULT_RANGE), "statistic", 4);
  return [number("spans", "Spans", base, count), number("errors", "Errors", [...base, ERRORS], count), number("p95", "p95 duration", base, p95)];
}

const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

function describe(service: CatalogService, widgets: WidgetDraft[]): string {
  const named = widgets
    .filter((entry) => entry.type !== "statistic")
    .slice(0, 3)
    .map((entry) => lowerFirst(entry.title));
  const list = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : (named[0] ?? "");
  return service.id === "general" ? `Requests, errors and latency across every service: ${list}.` : `${service.name} at a glance: ${list}.`;
}

// Lays widgets out in full rows, keeping their order where it can: a widget that does not fit what is left of a
// row waits until the row is full, and a half-width widget left alone at the end takes the whole row.
export function packRows(widgets: WidgetDraft[]): WidgetDraft[] {
  const packed: WidgetDraft[] = [];
  let waiting: WidgetDraft[] = [];
  let used = 0;
  const place = (widget: WidgetDraft) => {
    if (used + widget.width > 12) return false;
    packed.push(widget);
    used = (used + widget.width) % 12;
    return true;
  };
  for (const widget of widgets) {
    if (!place(widget)) waiting.push(widget);
    if (used === 0 && waiting.length) waiting = waiting.filter((next) => !place(next));
  }
  const last = packed.at(-1);
  if (used === 6 && last?.width === 6) packed[packed.length - 1] = { ...last, width: 12 };
  return [...packed, ...waiting];
}

export function templateOf(service: CatalogService): DashboardTemplate {
  const queries = service.queries.flatMap((entry) => widgetFor(entry) ?? []).slice(0, TEMPLATE_QUERY_WIDGETS);
  const widgets = packRows([...headline(service), ...queries]);
  const { id, name, group, logo, darkLogo, icon, keywords } = service;
  return { id, name: service.id === "general" ? "Overview" : name, group, logo, darkLogo, icon, keywords, description: describe(service, widgets), widgets };
}

export const DASHBOARD_TEMPLATES: DashboardTemplate[] = QUERY_CATALOG.map(templateOf);

export const FEATURED_TEMPLATES = FEATURED_TEMPLATE_IDS.flatMap((id) => DASHBOARD_TEMPLATES.find((template) => template.id === id) ?? []);

// The templates whose service the query catalog's search finds (by name, group or keyword), and the overview by its name.
export function searchTemplates(search: string): DashboardTemplate[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return DASHBOARD_TEMPLATES;
  const found = new Set(searchCatalog(needle).map((service) => service.id));
  return DASHBOARD_TEMPLATES.filter((template) => found.has(template.id) || template.name.toLowerCase().includes(needle));
}

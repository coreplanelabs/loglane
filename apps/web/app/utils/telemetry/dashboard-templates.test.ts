import { expect, test } from "bun:test";
import { canPinToDashboard, sanitizeExplorerQuery } from "@loglane/telemetry/explorer";
import { CHART_TYPES, WIDGET_TYPES, WIDGET_WIDTHS } from "~/utils/api-types";
import { hasHeatmap } from "~/utils/dashboards";
import { defaultExplorerQuery } from "~/utils/telemetry/query";
import { DASHBOARD_TEMPLATES, FEATURED_TEMPLATE_IDS, FEATURED_TEMPLATES, packRows, TEMPLATE_QUERY_WIDGETS } from "./dashboard-templates";
import { QUERY_CATALOG } from "./query-catalog";

test("every catalog service has a template, and the featured ones exist", () => {
  expect(DASHBOARD_TEMPLATES.map((template) => template.id)).toEqual(QUERY_CATALOG.map((service) => service.id));
  expect(FEATURED_TEMPLATES.map((template) => template.id)).toEqual([...FEATURED_TEMPLATE_IDS]);
});

test("every template is a dashboard the server accepts", () => {
  for (const template of DASHBOARD_TEMPLATES) {
    expect(template.widgets.length).toBeGreaterThanOrEqual(8);
    expect(template.widgets.length).toBeLessThanOrEqual(TEMPLATE_QUERY_WIDGETS + 3);
    expect(template.description.length).toBeGreaterThan(20);
    for (const widget of template.widgets) {
      expect(WIDGET_TYPES).toContain(widget.type);
      expect(WIDGET_WIDTHS).toContain(widget.width);
      expect(canPinToDashboard(sanitizeExplorerQuery(widget.query))).toBe(true);
      expect(widget.title.length).toBeLessThanOrEqual(120);
      // A chart type is one the query can be drawn as; a heatmap only for a heatmap query.
      if (widget.type !== "list") expect(CHART_TYPES as readonly string[]).toContain(widget.type);
      if (widget.type === "heatmap") expect(hasHeatmap(widget.query)).toBe(true);
    }
  }
});

test("a service template opens on its big numbers, the overview on its charts", () => {
  const redis = DASHBOARD_TEMPLATES.find((template) => template.id === "redis");
  expect(redis?.widgets.slice(0, 3).map((widget) => [widget.title, widget.type])).toEqual([
    ["Spans", "statistic"],
    ["Errors", "statistic"],
    ["p95 duration", "statistic"],
  ]);
  expect(DASHBOARD_TEMPLATES[0]?.name).toBe("Overview");
  expect(DASHBOARD_TEMPLATES[0]?.widgets.some((widget) => widget.type === "statistic")).toBe(false);
  expect(DASHBOARD_TEMPLATES.flatMap((template) => template.widgets).some((widget) => widget.type === "stacked")).toBe(true);
});

test("templates fill every row: a wide widget waits for the half row before it, a lone half takes the row", () => {
  const at = (width: 4 | 6 | 12, title: string) => ({ title, width, type: "table" as const, query: defaultExplorerQuery() });
  const packed = packRows([at(6, "a"), at(12, "wide"), at(6, "b"), at(6, "c")]);
  expect(packed.map((widget) => [widget.title, widget.width])).toEqual([
    ["a", 6],
    ["b", 6],
    ["wide", 12],
    ["c", 12],
  ]);
  for (const template of DASHBOARD_TEMPLATES) {
    let used = 0;
    for (const widget of template.widgets) used = (used + widget.width) % 12;
    expect(used).toBe(0);
  }
});

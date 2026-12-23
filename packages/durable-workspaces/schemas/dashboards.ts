import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { lenientJson } from "./json";

// `list` shows a non-calculation query (requests, traces, patterns, raw data) as its latest rows; the
// others draw a calculation query: `heatmap` a heatmap calculation, `stacked` bars per time bucket.
export const WIDGET_TYPES = ["timeseries", "stacked", "bar", "statistic", "table", "heatmap", "list"] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];
export const WIDGET_WIDTHS = [4, 6, 12] as const;
export type WidgetWidth = (typeof WIDGET_WIDTHS)[number];

// `widgets` holds Widget[] (operations/dashboards.ts) and `default_range` a TimeRange. A widget carries
// its own copy of a query, so it does not change when a saved query does, and deleting a saved query
// leaves dashboards alone.
export const dashboards = sqliteTable(
  "dashboards",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    widgets: lenientJson("widgets").notNull(),
    // The range the dashboard opens with (the time picker can change it); absent opens on the last hour.
    defaultRange: lenientJson("default_range"),
    // User ids: who created the row and who changed it last (the creator until someone edits it).
    createdBy: text("created_by"),
    lastEditedBy: text("last_edited_by"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    version: integer("version").notNull().default(1),
    // Deletes are soft: the row stays, set here, and every read leaves it out.
    deletedAt: integer("deleted_at"),
    deletedBy: text("deleted_by"),
  },
  (table) => [index("dashboards_updated_idx").on(table.updatedAt)],
);

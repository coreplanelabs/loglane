import type { ExplorerQuery, TimeRange } from "@loglane/telemetry/explorer";
import type { dashboards, savedQueries } from "../schemas";
import type { WidgetType, WidgetWidth } from "../schemas/dashboards";
import type { SoftDeleteColumns } from "./soft-delete";

export type SavedQueryRow = typeof savedQueries.$inferSelect;
export type InsertSavedQuery = typeof savedQueries.$inferInsert;
// A row as the operations hand it out: its JSON read back through the explorer's sanitiser.
export type SavedQuery = Omit<SavedQueryRow, "query" | SoftDeleteColumns> & { query: ExplorerQuery };

export type DashboardRow = typeof dashboards.$inferSelect;
export type InsertDashboard = typeof dashboards.$inferInsert;

// One chart, number or table: its own query, run over the dashboard's range. Widgets have ids so the
// UI can tell them apart across saves.
export interface Widget {
  id: string;
  title: string;
  type: WidgetType;
  width: WidgetWidth;
  query: ExplorerQuery;
}
export type Dashboard = Omit<DashboardRow, "widgets" | "defaultRange" | SoftDeleteColumns> & { widgets: Widget[]; defaultRange: TimeRange | null };
export type { EventsSnapshotDocument, ResultsSnapshotDocument, Snapshot, SnapshotDocument, SnapshotKind, SnapshotRow, SnapshotVisibility } from "./snapshots";

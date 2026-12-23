import type { dashboardShares } from "../schemas/shares";

export type ShareRow = typeof dashboardShares.$inferSelect;
export type InsertShareRow = typeof dashboardShares.$inferInsert;

// A share as the owner sees it: never the hash or the sealed token, but the link's path, opened again.
export interface Share {
  id: string;
  dashboardId: string;
  // Null for the whole dashboard; otherwise the one widget the link (an embed) shows.
  widgetId: string | null;
  path: string;
  tokenHint: string;
  createdAt: number;
  // User ids: who created it and who changed it last.
  createdBy: string | null;
  lastEditedBy: string | null;
  expiresAt: number | null;
  lastViewedAt: number | null;
}

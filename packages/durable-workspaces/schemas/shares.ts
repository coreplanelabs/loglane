import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Public links to a dashboard (widget_id null) or to one of its widgets (an embeddable chart). The token
// is looked up by its SHA-256 hash; a sealed copy is kept too, so the owner can copy the link again
// later. A revoked row stays as a record and never comes back: rotating revokes it and inserts a new one.
// There is no foreign key to dashboards (the store uses none); resolving a link checks that the
// dashboard and the widget still exist, so deleting either kills its links.
export const dashboardShares = sqliteTable(
  "dashboard_shares",
  {
    id: text("id").primaryKey(),
    dashboardId: text("dashboard_id").notNull(),
    widgetId: text("widget_id"),
    tokenCiphertext: text("token_ciphertext").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    tokenHint: text("token_hint").notNull(),
    createdAt: integer("created_at").notNull(),
    // User ids: who created the row and who changed it last (the creator until someone edits it).
    createdBy: text("created_by"),
    lastEditedBy: text("last_edited_by"),
    revokedAt: integer("revoked_at"),
    expiresAt: integer("expires_at"),
    lastViewedAt: integer("last_viewed_at"),
  },
  (table) => [
    index("dashboard_shares_dashboard_idx").on(table.dashboardId, table.revokedAt),
    // One live link per dashboard and per widget. NULLs are distinct in a unique index, hence the coalesce.
    // drizzle-kit 0.31 quotes this expression wrongly in generated SQL: check the migration by hand.
    uniqueIndex("dashboard_shares_live_unq").on(table.dashboardId, sql`coalesce(${table.widgetId}, '')`).where(sql`${table.revokedAt} IS NULL`),
  ],
);

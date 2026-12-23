import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// The workspaces this person opened and when, so the app can land them back in the last one.
export const workspaceVisits = sqliteTable("workspace_visits", {
  workspaceId: text("workspace_id").primaryKey(),
  lastVisitedAt: integer("last_visited_at").notNull(),
  visits: integer("visits").notNull().default(0),
});

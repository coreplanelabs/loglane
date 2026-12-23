import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { lenientJson } from "./json";

// A query saved from the explorer. `query` is the explorer's own model (ExplorerQuery), range included:
// opening the saved query opens that range. Names are unique among live queries, ignoring case.
export const savedQueries = sqliteTable(
  "saved_queries",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    query: lenientJson("query").notNull(),
    // User ids: who created the row and who changed it last (the creator until someone edits it).
    createdBy: text("created_by"),
    lastEditedBy: text("last_edited_by"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    // Bumped on every write; an update names the version it read, so two editors cannot silently overwrite each other.
    version: integer("version").notNull().default(1),
    // Deletes are soft: the row stays, set here, and every read leaves it out.
    deletedAt: integer("deleted_at"),
    deletedBy: text("deleted_by"),
  },
  // Partial, so a deleted query's name can be used again.
  (table) => [index("saved_queries_updated_idx").on(table.updatedAt), uniqueIndex("saved_queries_name_unq").on(sql`lower(${table.name})`).where(sql`${table.deletedAt} IS NULL`)],
);

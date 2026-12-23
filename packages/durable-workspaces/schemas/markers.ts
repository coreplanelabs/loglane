import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { lenientJson } from "./json";

// Markers note when something happened (a deploy, a release, an incident, a config change) so every time
// chart can show it. A marker is a point (end_time null) or a range. Lists read by time window, newest
// first, hence the index on start_time; a range that started before the window but runs into it is found
// through end_time. The release fields (environment, release, repository, commit, ref, author, source,
// status, tags) are what a CI step knows about a deploy; the Changes tab of a marker compares them with the
// previous marker of the same service, found through the (service, start_time) index.
export const markers = sqliteTable(
  "markers",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    type: text("type"),
    url: text("url"),
    service: text("service"),
    startTime: integer("start_time").notNull(),
    endTime: integer("end_time"),
    metadata: lenientJson("metadata"),
    environment: text("environment"),
    // `version` is taken by the optimistic-locking counter, and COMMIT is an SQL keyword, hence the names.
    release: text("release_version"),
    repository: text("repository"),
    commit: text("commit_sha"),
    ref: text("ref"),
    author: text("author"),
    source: text("source"),
    status: text("status"),
    tags: lenientJson("tags"),
    // Deletes are soft: a deleted marker keeps its row with deleted_at set, and every read leaves it out.
    deletedAt: integer("deleted_at"),
    // User ids: who created the row and who changed it last (the creator until someone edits it).
    createdBy: text("created_by").notNull(),
    lastEditedBy: text("last_edited_by"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    version: integer("version").notNull().default(1),
  },
  (table) => [index("markers_start_idx").on(table.startTime), index("markers_end_idx").on(table.endTime), index("markers_service_start_idx").on(table.service, table.startTime)],
);

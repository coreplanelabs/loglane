import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export type RetentionRunStatus = "running" | "succeeded" | "failed";

// One row per run of the daily retention job.
export const retentionRuns = sqliteTable(
  "retention_runs",
  {
    id: text("id").primaryKey(),
    startedAt: integer("started_at").notNull(),
    finishedAt: integer("finished_at"),
    status: text("status").$type<RetentionRunStatus>().notNull(),
    retentionDays: integer("retention_days").notNull(),
    cutoff: text("cutoff").notNull(),
    detail: text("detail"),
  },
  (table) => [index("retention_runs_started_idx").on(table.startedAt), check("retention_runs_status_check", sql`${table.status} IN ('running', 'succeeded', 'failed')`)],
);

import type { retentionRuns } from "../schemas";

export type RetentionRun = typeof retentionRuns.$inferSelect;
export type InsertRetentionRun = typeof retentionRuns.$inferInsert;

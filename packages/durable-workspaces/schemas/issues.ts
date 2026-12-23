import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const ISSUE_STATUSES = ["open", "resolved", "ignored"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

// One row per error fingerprint. The id is derived from the fingerprint, so the ingest worker can
// stamp it on events (the lake's issueId column, $metadata.issueId) before the row exists. Occurrences live in the
// lake; this row holds counts and the latest sample. Ingest updates counts without bumping `version`,
// so a status change in the UI only conflicts with another status change (or a regression).
export const issues = sqliteTable(
  "issues",
  {
    id: text("id").primaryKey(),
    fingerprint: text("fingerprint").notNull().unique(),
    // The dataset the issue was first seen in; the same error in another dataset joins this issue.
    dataset: text("dataset").notNull(),
    service: text("service"),
    exceptionType: text("exception_type").notNull(),
    message: text("message").notNull(),
    // The top in-app stack frame, without line numbers.
    culprit: text("culprit"),
    stacktrace: text("stacktrace"),
    lastTraceId: text("last_trace_id"),
    lastSpanId: text("last_span_id"),
    firstSeenAt: integer("first_seen_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    count: integer("count").notNull().default(0),
    status: text("status", { enum: ISSUE_STATUSES }).notNull().default("open"),
    resolvedAt: integer("resolved_at"),
    regressedAt: integer("regressed_at"),
    regressionCount: integer("regression_count").notNull().default(0),
    version: integer("version").notNull().default(1),
    // User ids. Ingest opens issues, so the creator is null (the system); the last editor is whoever last
    // changed the status, null until someone does.
    createdBy: text("created_by"),
    lastEditedBy: text("last_edited_by"),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("issues_status_last_seen_idx").on(table.status, table.lastSeenAt),
    index("issues_status_count_idx").on(table.status, table.count),
    index("issues_last_seen_idx").on(table.lastSeenAt),
    index("issues_service_idx").on(table.service),
  ],
);

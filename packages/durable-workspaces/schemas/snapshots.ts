import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Who may open a snapshot link: anyone who has it, or only people signed in to this Loglane.
export const SNAPSHOT_VISIBILITIES = ["public", "members"] as const;
export type SnapshotVisibility = (typeof SNAPSHOT_VISIBILITIES)[number];

// What a snapshot froze: a query's results (charts, table, Outliers), one trace's spans and logs, or one
// request's events.
export const SNAPSHOT_KINDS = ["results", "trace", "request"] as const;
export type SnapshotKind = (typeof SNAPSHOT_KINDS)[number];

// Frozen query results, shared by link. The results live in R2 (`object_key`), so they outlast the
// telemetry's retention; this row says who may open them and until when. The token is looked up by
// its SHA-256 hash, and a sealed copy lets the owner copy the link again. Revoking deletes the R2 object
// and keeps the row as a record.
export const querySnapshots = sqliteTable(
  "query_snapshots",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    // Free-form text from whoever shared it: what to look at, and why.
    description: text("description"),
    kind: text("kind", { enum: SNAPSHOT_KINDS }).notNull().default("results"),
    visibility: text("visibility", { enum: SNAPSHOT_VISIBILITIES }).notNull(),
    objectKey: text("object_key").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    // The window the results cover, for the list.
    rangeFrom: integer("range_from").notNull(),
    rangeTo: integer("range_to").notNull(),
    hasOutliers: integer("has_outliers", { mode: "boolean" }).notNull(),
    tokenCiphertext: text("token_ciphertext").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    tokenHint: text("token_hint").notNull(),
    createdAt: integer("created_at").notNull(),
    // User ids: who created the row and who changed it last (the creator until someone edits it).
    createdBy: text("created_by"),
    lastEditedBy: text("last_edited_by"),
    expiresAt: integer("expires_at"),
    revokedAt: integer("revoked_at"),
    lastViewedAt: integer("last_viewed_at"),
  },
  (table) => [index("query_snapshots_created_idx").on(table.revokedAt, table.createdAt)],
);

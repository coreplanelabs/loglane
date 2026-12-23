import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// The DO index: a second D1 database for lookups that cross workspaces.
// A public link (a dashboard share, a snapshot, a heartbeat's ping URL) arrives with only its token, so
// this table says which workspace's Durable Object holds it. The token is never stored, only its SHA-256.
export const PUBLIC_LINK_KINDS = ["share", "snapshot", "heartbeat"] as const;
export type PublicLinkKind = (typeof PUBLIC_LINK_KINDS)[number];

export const publicLinks = sqliteTable(
  "public_links",
  {
    tokenHash: text("token_hash").primaryKey(),
    kind: text("kind").$type<PublicLinkKind>().notNull(),
    workspaceId: text("workspace_id").notNull(),
    resourceId: text("resource_id").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("public_links_workspace_idx").on(table.workspaceId), index("public_links_resource_idx").on(table.resourceId)],
);

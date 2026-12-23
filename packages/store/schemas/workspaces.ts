import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import { type PermissionString, type WorkspacePosition, workspacePositions } from "./permissions";
import { users } from "./users";

// Tenancy. Identity and membership live here in D1; everything a workspace
// owns (queries, dashboards, alerts, issues…) lives in that workspace's Durable Object.

// The slug is the first segment of every app URL (/<slug>/explore). Deletes are soft: the row stays
// with deleted_at set and purge_after when its data goes; the slug stays taken until then.
export const workspaces = sqliteTable(
  "workspaces",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description"),
    // A company domain: people who sign up with an address at it may join on their own once
    // auto_join_enabled_at is set.
    domain: text("domain"),
    autoJoinEnabledAt: integer("auto_join_enabled_at"),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    lastEditedBy: text("last_edited_by").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
    deletedBy: text("deleted_by"),
    purgeAfter: integer("purge_after"),
    purgedAt: integer("purged_at"),
    // When its Durable Object was initialised.
    initialisedAt: integer("initialised_at"),
    // When the icon (a company favicon fetched at creation, or an upload) last changed; null without one.
    // The image itself is in KV under workspace-icon:<id>.
    iconUpdatedAt: integer("icon_updated_at"),
  },
  (table) => [index("workspaces_domain_idx").on(table.domain), index("workspaces_owner_idx").on(table.ownerId)],
);

export const workspaceMembers = sqliteTable(
  "workspace_members",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    position: text("position").$type<WorkspacePosition>().notNull(),
    scopes: text("scopes", { mode: "json" }).$type<PermissionString[]>().notNull(),
    invitedBy: text("invited_by").references(() => users.id),
    lastActiveAt: integer("last_active_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    lastEditedBy: text("last_edited_by"),
  },
  (table) => [
    unique("workspace_members_unq").on(table.workspaceId, table.userId),
    index("workspace_members_user_idx").on(table.userId),
    check("workspace_members_position_check", sql.raw(`position IN (${workspacePositions.map((p) => `'${p}'`).join(", ")})`)),
  ],
);

export const INVITE_STATUSES = ["pending", "accepted", "expired", "revoked"] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

// An invitation by email. The token rides in the link (/signup?invite=<token>); only its SHA-256 is kept.
export const invites = sqliteTable(
  "invites",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    email: text("email").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    position: text("position").$type<WorkspacePosition>().notNull(),
    status: text("status").$type<InviteStatus>().notNull().default("pending"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lastEditedBy: text("last_edited_by").notNull(),
    acceptedBy: text("accepted_by").references(() => users.id),
    acceptedAt: integer("accepted_at"),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [index("invites_email_idx").on(table.email), index("invites_workspace_idx").on(table.workspaceId, table.status)],
);

// API keys (llk_…) belong to one workspace and one person, and carry a subset of that person's scopes.
// Only a SHA-256 hash of the secret is stored; the secret is shown once.
export const apiKeys = sqliteTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    hash: text("hash").notNull().unique(),
    hint: text("hint").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    scopes: text("scopes", { mode: "json" }).$type<PermissionString[]>().notNull(),
    createdBy: text("created_by").notNull(),
    lastEditedBy: text("last_edited_by").notNull(),
    lastActiveAt: integer("last_active_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (table) => [index("api_keys_workspace_idx").on(table.workspaceId, table.deletedAt), index("api_keys_owner_idx").on(table.ownerId)],
);

// Ingest tokens (lli_…): write-only, used on events./otel./otel-grpc., and they name the workspace the
// events land in. Only a SHA-256 hash of the secret is stored; the secret is shown once.
export const telemetryTokens = sqliteTable(
  "telemetry_tokens",
  {
    id: text("id").primaryKey(),
    hash: text("hash").notNull().unique(),
    hint: text("hint").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdBy: text("created_by").notNull(),
    lastEditedBy: text("last_edited_by").notNull(),
    lastUsedAt: integer("last_used_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    revokedAt: integer("revoked_at"),
  },
  (table) => [index("telemetry_tokens_workspace_idx").on(table.workspaceId, table.revokedAt)],
);

import type { Dashboard, SavedQuery } from "@loglane/durable-workspaces/models";
import type { Share } from "@loglane/durable-workspaces/models/shares";
import type { Snapshot } from "@loglane/durable-workspaces/models/snapshots";
import type { Event } from "./event";

export const libraryEventTypes = [
  "saved_query.created",
  "saved_query.updated",
  "saved_query.deleted",
  "dashboard.created",
  "dashboard.updated",
  "dashboard.deleted",
  "dashboard_share.created",
  "dashboard_share.updated",
  "dashboard_share.rotated",
  "dashboard_share.deleted",
  "dashboard_share.viewed",
  "query_snapshot.created",
  "query_snapshot.updated",
  "query_snapshot.deleted",
  "query_snapshot.viewed",
] as const;

type SavedQueryEvent<Type extends string> = Event<Type, "saved_query", { query: SavedQuery }>;
export type SavedQueryCreated = SavedQueryEvent<"saved_query.created">;
export type SavedQueryUpdated = SavedQueryEvent<"saved_query.updated">;
export type SavedQueryDeleted = SavedQueryEvent<"saved_query.deleted">;

type DashboardEvent<Type extends string> = Event<Type, "dashboard", { dashboard: Dashboard }>;
export type DashboardCreated = DashboardEvent<"dashboard.created">;
export type DashboardUpdated = DashboardEvent<"dashboard.updated">;
export type DashboardDeleted = DashboardEvent<"dashboard.deleted">;

// A link without its path or token hint: the path holds the token, which opens the dashboard to anyone.
export type ShareRecord = Omit<Share, "path" | "tokenHint">;
type ShareEvent<Type extends string, Data extends Record<string, unknown> = { share: ShareRecord }> = Event<Type, "dashboard_share", Data>;
export type DashboardShareCreated = ShareEvent<"dashboard_share.created">;
export type DashboardShareUpdated = ShareEvent<"dashboard_share.updated">;
export type DashboardShareRotated = ShareEvent<"dashboard_share.rotated">;
export type DashboardShareDeleted = ShareEvent<"dashboard_share.deleted">;
// A public link opened by anyone, signed in or not. The resource is the link; the dashboard is in data.
export type DashboardShareViewed = ShareEvent<"dashboard_share.viewed", { dashboardId: string; widgetId: string | null }>;

// Without its path or token hint, as for links.
export type SnapshotRecord = Omit<Snapshot, "path" | "tokenHint">;
type SnapshotEvent<Type extends string, Data extends Record<string, unknown> = { snapshot: SnapshotRecord }> = Event<Type, "query_snapshot", Data>;
export type QuerySnapshotCreated = SnapshotEvent<"query_snapshot.created">;
export type QuerySnapshotUpdated = SnapshotEvent<"query_snapshot.updated">;
export type QuerySnapshotDeleted = SnapshotEvent<"query_snapshot.deleted">;
// Opened through its link; `member` when the viewer was signed in as a member of the workspace.
export type QuerySnapshotViewed = SnapshotEvent<"query_snapshot.viewed", { public: boolean; member: boolean; kind: string }>;

export type LibraryInternalEvent =
  | SavedQueryCreated
  | SavedQueryUpdated
  | SavedQueryDeleted
  | DashboardCreated
  | DashboardUpdated
  | DashboardDeleted
  | DashboardShareCreated
  | DashboardShareUpdated
  | DashboardShareRotated
  | DashboardShareDeleted
  | DashboardShareViewed
  | QuerySnapshotCreated
  | QuerySnapshotUpdated
  | QuerySnapshotDeleted
  | QuerySnapshotViewed;

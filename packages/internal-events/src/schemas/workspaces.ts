import type { ApiKey } from "@loglane/store/api-keys";
import type { Invite } from "@loglane/store/invites";
import type { TelemetryToken } from "@loglane/store/telemetry-tokens";
import type { Workspace, WorkspaceMember } from "@loglane/store/workspaces";
import type { Event } from "./event";

export const workspaceEventTypes = [
  "workspace.created",
  "workspace.updated",
  "workspace.deleted",
  "workspace.visited",
  "workspace.first_telemetry_received",
  "workspace_avatar.updated",
  "workspace_avatar.deleted",
  "workspace_domain.claimed",
  "workspace_domain.released",
  "workspace_member.created",
  "workspace_member.updated",
  "workspace_member.deleted",
  "invite.created",
  "invite.deleted",
  "invite.accepted",
  "invite.link_resolved",
  "api_key.created",
  "api_key.updated",
  "api_key.deleted",
  "telemetry_token.created",
  "telemetry_token.updated",
  "telemetry_token.deleted",
] as const;

type WorkspaceEvent<Type extends string, Data extends Record<string, unknown> = { workspace: Workspace }> = Event<Type, "workspace", Data>;

export type WorkspaceCreated = WorkspaceEvent<"workspace.created", { workspace: Workspace; source: "signup" | "manual" }>;
export type WorkspaceUpdated = WorkspaceEvent<"workspace.updated", { workspace: Workspace; previous: Workspace; changes: string[] }>;
export type WorkspaceDeleted = WorkspaceEvent<"workspace.deleted">;
export type WorkspaceVisited = WorkspaceEvent<"workspace.visited">;
export type WorkspaceFirstTelemetryReceived = WorkspaceEvent<"workspace.first_telemetry_received", { dataset: string; source: string }>;
export type WorkspaceAvatarUpdated = Event<"workspace_avatar.updated", "workspace", { workspace: Workspace; source: "upload" | "favicon"; contentType: string; bytes: number }>;
export type WorkspaceAvatarDeleted = Event<"workspace_avatar.deleted", "workspace", { workspace: Workspace }>;
export type WorkspaceDomainClaimed = Event<"workspace_domain.claimed", "workspace", { workspace: Workspace; domain: string; autoJoin: boolean }>;
export type WorkspaceDomainReleased = Event<"workspace_domain.released", "workspace", { workspace: Workspace; domain: string }>;

export type MemberJoinedVia = "owner" | "invite" | "domain";
export type WorkspaceMemberCreated = Event<"workspace_member.created", "workspace_member", { member: WorkspaceMember; via: MemberJoinedVia }>;
export type WorkspaceMemberUpdated = Event<"workspace_member.updated", "workspace_member", { member: WorkspaceMember; previousPosition: WorkspaceMember["position"] }>;
export type WorkspaceMemberDeleted = Event<"workspace_member.deleted", "workspace_member", { member: WorkspaceMember; reason: "removed" | "left" }>;

type InviteEvent<Type extends string, Data extends Record<string, unknown> = { invite: Invite }> = Event<Type, "invite", Data>;
export type InviteCreated = InviteEvent<"invite.created", { invite: Invite; emailed: boolean }>;
export type InviteDeleted = InviteEvent<"invite.deleted">;
export type InviteAccepted = InviteEvent<"invite.accepted", { invite: Invite; userId: string }>;
export type InviteLinkResolved = InviteEvent<"invite.link_resolved", { invite: Invite; signedIn: boolean }>;

type ApiKeyEvent<Type extends string> = Event<Type, "api_key", { key: ApiKey }>;
export type ApiKeyCreated = ApiKeyEvent<"api_key.created">;
export type ApiKeyUpdated = ApiKeyEvent<"api_key.updated">;
export type ApiKeyDeleted = ApiKeyEvent<"api_key.deleted">;

type TelemetryTokenEvent<Type extends string> = Event<Type, "telemetry_token", { token: TelemetryToken }>;
export type TelemetryTokenCreated = TelemetryTokenEvent<"telemetry_token.created">;
export type TelemetryTokenUpdated = TelemetryTokenEvent<"telemetry_token.updated">;
export type TelemetryTokenDeleted = TelemetryTokenEvent<"telemetry_token.deleted">;

export type WorkspaceInternalEvent =
  | WorkspaceCreated
  | WorkspaceUpdated
  | WorkspaceDeleted
  | WorkspaceVisited
  | WorkspaceFirstTelemetryReceived
  | WorkspaceAvatarUpdated
  | WorkspaceAvatarDeleted
  | WorkspaceDomainClaimed
  | WorkspaceDomainReleased
  | WorkspaceMemberCreated
  | WorkspaceMemberUpdated
  | WorkspaceMemberDeleted
  | InviteCreated
  | InviteDeleted
  | InviteAccepted
  | InviteLinkResolved
  | ApiKeyCreated
  | ApiKeyUpdated
  | ApiKeyDeleted
  | TelemetryTokenCreated
  | TelemetryTokenUpdated
  | TelemetryTokenDeleted;

import type { Event } from "./event";

export const clientEventTypes = ["cli_session.created", "cli_session.approved", "cli_session.denied", "cli_session.token_issued", "cli.command_received", "page.viewed"] as const;

// The CLI's device login. The resource id is a prefix of the hash of its device code, never a code itself.
type CliSessionEvent<Type extends string, Data extends Record<string, unknown> = { clientName: string | null }> = Event<Type, "cli_session", Data>;
export type CliSessionCreated = CliSessionEvent<"cli_session.created">;
// The key is made when the CLI next polls (token_issued), so approving names only the workspace.
export type CliSessionApproved = CliSessionEvent<"cli_session.approved", { clientName: string | null; workspaceId: string }>;
export type CliSessionDenied = CliSessionEvent<"cli_session.denied">;
export type CliSessionTokenIssued = CliSessionEvent<"cli_session.token_issued", { clientName: string | null; apiKeyId: string }>;

// A command the CLI ran, sent by the CLI itself. Arguments are names only, never values.
export type CliCommandReceived = Event<
  "cli.command_received",
  "cli_command",
  { command: string; flags: string[]; version: string | null; ok: boolean | null; durationMs: number | null }
>;

// A page of the app opened, sent by the app. The path is the route pattern, so ids in it are kept.
export type PageViewed = Event<"page.viewed", "page", { path: string; route: string | null; referrer: string | null; title: string | null }>;

export type ClientInternalEvent = CliSessionCreated | CliSessionApproved | CliSessionDenied | CliSessionTokenIssued | CliCommandReceived | PageViewed;

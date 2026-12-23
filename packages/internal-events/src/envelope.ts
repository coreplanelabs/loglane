import type { InternalEventType } from "./schemas";

// Where an event came from: the client a person used, or the part
// of Loglane that acted on its own.
export const internalEventOrigins = ["web", "api", "cli", "mcp", "oauth", "public", "system:alerts", "system:cron", "system:ingest", "system:internal"] as const;

export type InternalEventOrigin = (typeof internalEventOrigins)[number];

export function isInternalEventOrigin(value: string): value is InternalEventOrigin {
  return (internalEventOrigins as readonly string[]).includes(value);
}

// Who acted. An API key acts for the person who made it; `email` and `name` are for the workspace's audit
// trail and never leave it (the copy shipped to Polylane keeps only type and id).
export type Actor =
  | { type: "user"; id: string; email?: string | null; name?: string | null }
  | { type: "api_key"; id: string; userId: string; email?: string | null; name?: string | null }
  | { type: "anonymous" }
  | { type: "system" };

// The person an actor's work belongs to, or null when nobody is behind it.
export function getActorUserId(actor: Actor): string | null {
  if (actor.type === "user") return actor.id;
  if (actor.type === "api_key") return actor.userId;
  return null;
}

export type InternalEventContext = {
  userAgent: string | null;
  colo: string | null;
  country: string | null;
  city: string | null;
  clientIp: string | null;
  requestId: string | null;
};

export interface BaseInternalEvent {
  id?: string;
  type: InternalEventType;
  // `build` is reserved: emit prepends the emitting build's stamp under it.
  data: { [key: string]: unknown };
  timestamp?: number;
  origin: InternalEventOrigin;
  originVersion?: string | null;
  actor: Actor;
  // Empty for the few events no workspace owns (a failed sign-in, the daily retention run): those are
  // shipped for analytics but have no workspace audit trail to go to.
  workspaceId: string;
  // Two emissions of one fact share it, so a consumer can count them once.
  deduplicationId?: string;
  resource: { type: string; id: string };
  context: InternalEventContext;
}

export function blankInternalEventContext(requestId: string | null = null): InternalEventContext {
  return { requestId, colo: null, country: null, city: null, clientIp: null, userAgent: null };
}

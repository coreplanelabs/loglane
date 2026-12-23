import type { Context } from "hono";
import {
  type Actor,
  type BaseInternalEvent,
  blankInternalEventContext,
  emit,
  emitMany,
  type EmitOptions,
  type InternalEvent,
  type InternalEventContext,
  type InternalEventEmitterEnv,
  type InternalEventOrigin,
} from "@loglane/internal-events";
import * as logger from "@loglane/core/logger";
import type { RouteEnv } from "./routes/types";

// Internal events from the api worker: every action anyone takes, and every action
// Loglane takes on its own, is an event on loglane-internal-events. Route handlers call emitEvent with what
// happened to which resource; who did it, from which client and where, are filled in from the request.

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Filled = "origin" | "actor" | "workspaceId" | "context";

// An event as a call site writes it: type, resource and data, and anything it wants to set itself.
export type EventInput = DistributiveOmit<InternalEvent, Filled> & Partial<Pick<BaseInternalEvent, Filled | "deduplicationId">>;

const WORKER = "loglane-api";
const CLIENTS: ReadonlySet<string> = new Set(["web", "cli", "mcp"]);

type Ctx = Context<RouteEnv>;

// The worker's name rides along for the build stamp.
function emitterEnv(env: InternalEventEmitterEnv): InternalEventEmitterEnv {
  return { ...env, LOGLANE_WORKER: WORKER };
}

// The client a request came from. The app, the CLI and the MCP host say who they are; otherwise an API key is
// the API, a session is the app, and a request with neither is a public link or a sign-in page.
export function requestOrigin(c: Ctx): InternalEventOrigin {
  const client = c.req.header("x-loglane-client");
  if (client && CLIENTS.has(client)) return client as InternalEventOrigin;
  const principal = c.get("principal");
  if (principal?.method === "api-key") return "api";
  if (principal?.method === "session") return "web";
  return "public";
}

// The client's version, when it says (the CLI and the app send x-loglane-client-version).
export function requestOriginVersion(c: Ctx): string | null {
  return c.req.header("x-loglane-client-version") ?? null;
}

export function requestActor(c: Ctx): Actor {
  const principal = c.get("principal");
  if (!principal) return { type: "anonymous" };
  const { user } = principal;
  if (principal.method === "api-key") return { type: "api_key", id: principal.apiKey.id, userId: user.id, email: user.email, name: user.name };
  return { type: "user", id: user.id, email: user.email, name: user.name };
}

export function requestEventContext(c: Ctx): InternalEventContext {
  const cf = (c.req.raw as Request & { cf?: IncomingRequestCfProperties }).cf;
  return {
    userAgent: c.req.header("user-agent") ?? null,
    colo: (cf?.colo as string | undefined) ?? null,
    country: (cf?.country as string | undefined) ?? null,
    city: (cf?.city as string | undefined) ?? null,
    clientIp: c.req.header("cf-connecting-ip") ?? null,
    requestId: c.get("requestId") ?? null,
  };
}

function fromRequest(c: Ctx, input: EventInput): BaseInternalEvent {
  return {
    origin: requestOrigin(c),
    originVersion: requestOriginVersion(c),
    actor: requestActor(c),
    workspaceId: c.get("workspace")?.id ?? "",
    context: requestEventContext(c),
    ...input,
  } as BaseInternalEvent;
}

// Emits an event about what this request did. Never throws: an event that cannot be sent is logged.
export function emitEvent(c: Ctx, input: EventInput, options?: EmitOptions): Promise<void> {
  return emit(emitterEnv(c.env), fromRequest(c, input), options).catch((error) => logger.error("Could not emit an internal event", { type: input.type }, error));
}

export function emitEvents(c: Ctx, inputs: EventInput[], options?: EmitOptions): Promise<void> {
  return emitMany(
    emitterEnv(c.env),
    inputs.map((input) => fromRequest(c, input)),
    options,
  ).catch((error) => logger.error("Could not emit internal events", { count: inputs.length, type: inputs[0]?.type }, error));
}

// An event Loglane caused on its own: the alert evaluator, the retention cron. The workspace is required (empty
// for the few events no workspace owns); the actor is the system unless the caller says otherwise.
export type SystemEventInput = EventInput & { workspaceId: string };

function fromSystem(input: SystemEventInput): BaseInternalEvent {
  return {
    origin: "system:internal",
    actor: { type: "system" },
    context: blankInternalEventContext((logger.getTag("requestId") as string) || null),
    ...input,
  } as BaseInternalEvent;
}

export function emitSystemEvent(env: InternalEventEmitterEnv, input: SystemEventInput, options?: EmitOptions): Promise<void> {
  return emit(emitterEnv(env), fromSystem(input), options).catch((error) => logger.error("Could not emit an internal event", { type: input.type }, error));
}

export function emitSystemEvents(env: InternalEventEmitterEnv, inputs: SystemEventInput[], options?: EmitOptions): Promise<void> {
  return emitMany(emitterEnv(env), inputs.map(fromSystem), options).catch((error) =>
    logger.error("Could not emit internal events", { count: inputs.length, type: inputs[0]?.type }, error),
  );
}

// The names of the fields a change touched, for `changes` on update events.
export function changedFields<T extends Record<string, unknown>>(before: T, after: T, ignore: readonly string[] = ["updatedAt", "version", "lastEditedBy"]): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((key) => !ignore.includes(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key])).sort();
}

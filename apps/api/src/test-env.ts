import { appendFileSync } from "node:fs";
import { fakeAlertNamespace } from "../../../packages/durable-alerts/test/fake-namespace";
import { fakeUserNamespace } from "../../../packages/durable-users/test/fake-namespace";
import { fakeWorkspaceNamespace } from "../../../packages/durable-workspaces/test/fake-namespace";
import { memoryKv } from "../../../packages/durable-workspaces/test/store";
import { testD1 } from "../../../packages/store/test/d1";
import { createUser, getUserByEmail, type User } from "@loglane/store/users";
import type { Workspace } from "@loglane/store/workspaces";
import { createSession, SESSION_COOKIE } from "./auth";
import type { Bindings } from "./bindings";
import type { BaseInternalEvent } from "@loglane/internal-events";
import { createWorkspaceForUser } from "./domains/workspaces";

export const testCtx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

// An api worker env for tests: the core and DO-index D1s over bun:sqlite, KV in memory, and fake
// DurableWorkspace / DurableUser / DurableAlert namespaces that run the real operations per object.
export function testEnv(overrides: Partial<Bindings> = {}): Bindings {
  const KV = memoryKv();
  const DO_INDEX = testD1("drizzle-index");
  return {
    DB: testD1(),
    DO_INDEX,
    KV,
    DurableWorkspace: fakeWorkspaceNamespace({ KV, DO_INDEX }),
    DurableUser: fakeUserNamespace(),
    DurableAlert: fakeAlertNamespace(),
    INTERNAL_EVENTS: eventQueue(),
    LOGLANE_DOMAIN: "logs.example.com",
    ...overrides,
  } as Bindings;
}

// LOGLANE_DUMP_EVENTS=<file> appends every event the tests emit, one JSON line each, to inspect what events carry.
function dump(events: BaseInternalEvent[], sent: BaseInternalEvent[]) {
  events.push(...sent);
  const file = process.env.LOGLANE_DUMP_EVENTS;
  if (file) appendFileSync(file, sent.map((event) => `${JSON.stringify(event)}\n`).join(""));
}

// A loglane-internal-events queue that keeps what it is sent, for tests to read with sentEvents.
const queued = new WeakMap<object, BaseInternalEvent[]>();
export function eventQueue(): Queue<BaseInternalEvent> {
  const events: BaseInternalEvent[] = [];
  const queue = {
    send: async (body: BaseInternalEvent) => void dump(events, [body]),
    sendBatch: async (messages: { body: BaseInternalEvent }[]) =>
      void dump(
        events,
        messages.map((message) => message.body),
      ),
  } as unknown as Queue<BaseInternalEvent>;
  queued.set(queue, events);
  return queue;
}

// The events emitted so far, after letting deferred sends run. Filtered to one type, or to several.
export async function sentEvents(env: Bindings, ...types: string[]): Promise<BaseInternalEvent[]> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  const events = (env.INTERNAL_EVENTS && queued.get(env.INTERNAL_EVENTS)) || [];
  return types.length ? events.filter((event) => types.includes(event.type)) : [...events];
}

export interface TestMember {
  user: User;
  workspace: Workspace;
  cookie: string;
  /** Calls the app as this person: send("/api/v1/dashboards/" + workspace.id, "POST", body). */
  send: (path: string, method?: string, body?: unknown) => Promise<Response>;
}

// A verified person with a session and a workspace they own (pass `workspace` to join an existing one
// as a member instead).
export async function testMember(
  env: Bindings,
  app: { request: (url: string, init: RequestInit, env: Bindings, ctx: ExecutionContext) => Response | Promise<Response> },
  options: { email?: string; name?: string; workspace?: Workspace; position?: "admin" | "member" } = {},
): Promise<TestMember> {
  const email = options.email ?? "ada@example.com";
  const user = (await getUserByEmail(env, email)) ?? (await createUser(env, { email, source: "email", emailVerified: true, name: options.name ?? "Ada" }));
  let workspace = options.workspace;
  if (workspace) {
    const { addMember } = await import("@loglane/store/workspaces");
    await addMember(env, { workspaceId: workspace.id, userId: user.id, position: options.position ?? "member" });
  } else {
    workspace = await createWorkspaceForUser(env, user, { name: `${user.name ?? "Test"} Workspace`, slug: email.split("@")[0] ?? "test" });
  }
  const { token } = await createSession(env, user.id);
  const cookie = `${SESSION_COOKIE}=${token}`;
  const send = (path: string, method = "GET", body?: unknown) =>
    Promise.resolve(
      app.request(
        `https://logs.example.com${path}`,
        { method, headers: { cookie, origin: "https://logs.example.com", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
        env,
        testCtx,
      ),
    );
  return { user, workspace, cookie, send };
}

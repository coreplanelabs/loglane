import { expect, test } from "bun:test";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { PermissionScopes } from "@loglane/store/permissions";
import { app } from "../app";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";

async function signedIn() {
  const env = testEnv();
  const ada = await testMember(env, app);
  const ws = ada.workspace.id;
  const call = (path: string, init: RequestInit = {}) => app.request(`https://logs.example.com${path}`, init, env, testCtx);
  return { env, ada, ws, call, send: ada.send };
}

const issue = (n: number, service: string, lastSeenAt: number, count: number) => ({
  id: `iss_${n.toString(16).padStart(24, "0")}`,
  fingerprint: n.toString(16).padStart(40, "0"),
  dataset: "traces",
  service,
  exceptionType: n === 1 ? "TypeError" : "RangeError",
  message: `boom ${n}`,
  culprit: null,
  stacktrace: null,
  traceId: null,
  spanId: null,
  firstSeenAt: 1_000,
  lastSeenAt,
  count,
});

type Issue = { id: string; status: string; version: number; lastEditedBy: string | null };

test("a member lists, filters and resolves issues; a stale version is a 409", async () => {
  const { env, ada, ws, send } = await signedIn();
  await getWorkspaceStub(env, ws).issues.recordIssueOccurrences([issue(1, "api", 3_000, 1), issue(2, "web", 2_000, 9)]);

  const list = (await (await send(`/api/v1/issues/${ws}`)).json()) as { issues: Issue[]; nextCursor: string | null };
  expect(list.issues.map((i) => i.id)).toEqual([issue(1, "", 0, 0).id, issue(2, "", 0, 0).id]);
  const byCount = (await (await send(`/api/v1/issues/${ws}?sort=count&limit=1`)).json()) as { issues: Issue[]; nextCursor: string | null };
  expect(byCount.issues[0]?.id).toBe(issue(2, "", 0, 0).id);
  expect(byCount.nextCursor).toBeTruthy();
  const filtered = (await (await send(`/api/v1/issues/${ws}?service=api&q=typeerror`)).json()) as { issues: Issue[] };
  expect(filtered.issues).toHaveLength(1);
  expect(((await (await send(`/api/v1/issues/${ws}/services`)).json()) as { services: string[] }).services).toEqual(["api", "web"]);

  const id = issue(1, "", 0, 0).id;
  const resolved = await send(`/api/v1/issues/${ws}/${id}`, "PATCH", { version: 1, status: "resolved" });
  expect(resolved.status).toBe(200);
  expect((await resolved.json()) as Issue).toMatchObject({ status: "resolved", version: 2, lastEditedBy: ada.user.id });
  expect(((await (await send(`/api/v1/issues/${ws}?status=resolved`)).json()) as { issues: Issue[] }).issues).toHaveLength(1);

  const stale = await send(`/api/v1/issues/${ws}/${id}`, "PATCH", { version: 1, status: "ignored" });
  expect(stale.status).toBe(409);
  expect(((await stale.json()) as { data: { code: string } }).data.code).toBe("version_conflict");
  expect((await send(`/api/v1/issues/${ws}/${id}`, "PATCH", { version: 2, status: "nope" })).status).toBe(400);
  expect((await send(`/api/v1/issues/${ws}/iss_missing`)).status).toBe(404);
  expect((await send(`/api/v1/issues/${ws}?status=nope`)).status).toBe(400);
});

test("changing an issue's status is an issue.updated, and says it was resolved, ignored or reopened", async () => {
  const { env, ada, ws, send } = await signedIn();
  await getWorkspaceStub(env, ws).issues.recordIssueOccurrences([issue(1, "api", 3_000, 1)]);
  const id = issue(1, "", 0, 0).id;
  await send(`/api/v1/issues/${ws}/${id}`, "PATCH", { version: 1, status: "resolved" });
  await send(`/api/v1/issues/${ws}/${id}`, "PATCH", { version: 2, status: "open" });
  await send(`/api/v1/issues/${ws}/${id}`, "PATCH", { version: 3, status: "ignored" });

  const events = await sentEvents(env, "issue.updated", "issue.resolved", "issue.reopened", "issue.archived");
  expect(events.map((event) => event.type)).toEqual(["issue.updated", "issue.resolved", "issue.updated", "issue.reopened", "issue.updated", "issue.archived"]);
  for (const event of events) expect(event).toMatchObject({ workspaceId: ws, origin: "web", actor: { type: "user", id: ada.user.id }, resource: { type: "issue", id } });
  expect(events[0]?.data.changes).toContain("status");
  expect(events[3]?.data).toMatchObject({ how: "manual" });
});

test("another workspace's issues answer 403 Workspace not found", async () => {
  const { env, ws } = await signedIn();
  await getWorkspaceStub(env, ws).issues.recordIssueOccurrences([issue(1, "api", 3_000, 1)]);
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const denied = await bob.send(`/api/v1/issues/${ws}`);
  expect(denied.status).toBe(403);
  expect(((await denied.json()) as { message: string }).message).toBe("Workspace not found");
  expect(((await (await bob.send(`/api/v1/issues/${bob.workspace.id}`)).json()) as { issues: unknown[] }).issues).toEqual([]);
});

test("an API key can read and change issues within its scopes", async () => {
  const { env, ws, call, send } = await signedIn();
  await getWorkspaceStub(env, ws).issues.recordIssueOccurrences([issue(1, "api", 3_000, 1)]);
  const key = async (scopes?: string[]) => ((await (await send(`/api/v1/api-keys/${ws}`, "POST", { name: "agent", scopes })).json()) as { secret: string }).secret;
  const bearer = (secret: string) => ({ authorization: `Bearer ${secret}`, "content-type": "application/json" });
  const full = await key();
  const id = issue(1, "", 0, 0).id;
  expect((await call(`/api/v1/issues/${ws}`, { headers: bearer(full) })).status).toBe(200);
  expect((await call(`/api/v1/issues/${ws}/${id}`, { headers: bearer(full) })).status).toBe(200);
  const readOnly = await key([PermissionScopes.ISSUES_READ]);
  expect((await call(`/api/v1/issues/${ws}/${id}`, { method: "PATCH", headers: bearer(readOnly), body: JSON.stringify({ version: 1, status: "resolved" }) })).status).toBe(403);
  const patch = await call(`/api/v1/issues/${ws}/${id}`, { method: "PATCH", headers: bearer(full), body: JSON.stringify({ version: 1, status: "resolved" }) });
  expect(patch.status).toBe(200);
  expect((await call(`/api/v1/issues/${ws}`)).status).toBe(401);
});

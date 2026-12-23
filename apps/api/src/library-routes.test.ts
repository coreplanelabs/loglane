import { expect, test } from "bun:test";
import { PermissionScopes } from "@loglane/store/permissions";
import { app } from "./app";
import { sentEvents, testCtx, testEnv, testMember } from "./test-env";

async function signedIn() {
  const env = testEnv();
  const ada = await testMember(env, app);
  const ws = ada.workspace.id;
  const call = (path: string, init: RequestInit = {}) => app.request(`https://logs.example.com${path}`, init, env, testCtx);
  return { env, ada, ws, call, send: ada.send };
}

const errorsQuery = {
  view: "calculations",
  range: { kind: "relative", ms: 3_600_000 },
  calculations: [{ operator: "count" }],
  groupBys: [{ type: "string", value: "$metadata.service" }],
};

test("a member saves a query and puts a copy of it on a dashboard, recorded as theirs", async () => {
  const { send, ws, ada } = await signedIn();
  const created = await send(`/api/v1/queries/${ws}`, "POST", { name: "Errors by service", query: errorsQuery });
  expect(created.status).toBe(201);
  const query = (await created.json()) as { id: string; query: Record<string, unknown>; createdBy: string; lastEditedBy: string };
  expect(query).toMatchObject({ createdBy: ada.user.id, lastEditedBy: ada.user.id });

  const dashboard = await send(`/api/v1/dashboards/${ws}`, "POST", { name: "Overview", widgets: [{ title: "Errors", query: query.query, type: "bar", width: 6 }] });
  expect(dashboard.status).toBe(201);
  const { id: dashboardId, createdBy } = (await dashboard.json()) as { id: string; createdBy: string };
  expect(createdBy).toBe(ada.user.id);

  const read = (await (await send(`/api/v1/dashboards/${ws}/${dashboardId}`)).json()) as { widgets: Array<{ id: string; title: string; query: { view: string } }> };
  expect(read.widgets[0]?.id).toMatch(/^wdg_/);
  expect(read.widgets[0]?.query.view).toBe("calculations");

  // The widget keeps its copy when the saved query goes.
  expect((await send(`/api/v1/queries/${ws}/${query.id}`, "DELETE")).status).toBe(200);
  expect((await send(`/api/v1/queries/${ws}/${query.id}`)).status).toBe(404);
  const after = (await (await send(`/api/v1/dashboards/${ws}/${dashboardId}`)).json()) as { widgets: unknown[] };
  expect(after.widgets).toHaveLength(1);
});

test("saving, changing and deleting a query and a dashboard are internal events, attributed to the member", async () => {
  const { env, send, ws, ada } = await signedIn();
  const query = (await (await send(`/api/v1/queries/${ws}`, "POST", { name: "Errors", query: errorsQuery })).json()) as { id: string; version: number };
  await send(`/api/v1/queries/${ws}/${query.id}`, "PATCH", { name: "Errors by service", version: query.version });
  await send(`/api/v1/queries/${ws}/${query.id}`, "DELETE");
  const dashboard = (await (await send(`/api/v1/dashboards/${ws}`, "POST", { name: "Overview" })).json()) as { id: string };
  await send(`/api/v1/dashboards/${ws}/${dashboard.id}`, "DELETE");

  const events = await sentEvents(env, "saved_query.created", "saved_query.updated", "saved_query.deleted", "dashboard.created", "dashboard.deleted");
  expect(events.map((event) => event.type)).toEqual(["saved_query.created", "saved_query.updated", "saved_query.deleted", "dashboard.created", "dashboard.deleted"]);
  for (const event of events) {
    expect(event).toMatchObject({ workspaceId: ws, origin: "web", actor: { type: "user", id: ada.user.id } });
    expect(event.id).toStartWith("evt_");
  }
  expect(events[1]).toMatchObject({ resource: { type: "saved_query", id: query.id }, data: { query: { name: "Errors by service" } } });
  expect(events[4]).toMatchObject({ resource: { type: "dashboard", id: dashboard.id }, data: { dashboard: { name: "Overview" } } });
});

test("another workspace's library answers 403, and each workspace sees only its own", async () => {
  const { env, send, ws } = await signedIn();
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  await send(`/api/v1/queries/${ws}`, "POST", { name: "Errors", query: errorsQuery });
  const denied = await bob.send(`/api/v1/queries/${ws}`);
  expect(denied.status).toBe(403);
  expect(((await denied.json()) as { message: string }).message).toBe("Workspace not found");
  expect((await bob.send(`/api/v1/dashboards/${ws}`, "POST", { name: "Mine" })).status).toBe(403);
  const own = (await (await bob.send(`/api/v1/queries/${bob.workspace.id}`)).json()) as { queries: unknown[] };
  expect(own.queries).toEqual([]);
});

test("a key without dashboards:write can read dashboards but not create one", async () => {
  const { env, ada, ws, send } = await signedIn();
  await send(`/api/v1/dashboards/${ws}`, "POST", { name: "Overview" });
  const created = (await (await ada.send(`/api/v1/api-keys/${ws}`, "POST", { name: "ro", scopes: [PermissionScopes.DASHBOARDS_READ] })).json()) as { secret: string };
  const asKey = (method: string, body?: unknown) =>
    app.request(
      `https://logs.example.com/api/v1/dashboards/${ws}`,
      { method, headers: { authorization: `Bearer ${created.secret}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
      env,
      testCtx,
    );
  expect((await asKey("GET")).status).toBe(200);
  expect((await asKey("POST", { name: "x" })).status).toBe(403);
});

test("bad input is a 400, a stale version or a taken name a 409 with a code", async () => {
  const { send, ws } = await signedIn();
  expect((await send(`/api/v1/queries/${ws}`, "POST", { name: "", query: errorsQuery })).status).toBe(400);
  expect(
    (await send(`/api/v1/dashboards/${ws}`, "POST", { name: "x", widgets: [{ title: "x", query: { calculations: [{ operator: "p95" }] }, type: "bar", width: 6 }] })).status,
  ).toBe(400);
  expect((await send(`/api/v1/dashboards/${ws}`, "POST", { name: "x", widgets: [{ query: errorsQuery, type: "bar", width: 6 }] })).status).toBe(400);

  const query = (await (await send(`/api/v1/queries/${ws}`, "POST", { name: "Errors", query: errorsQuery })).json()) as { id: string };
  expect((await send(`/api/v1/queries/${ws}/${query.id}`, "PATCH", { version: 1, name: "Errors v2" })).status).toBe(200);
  const stale = await send(`/api/v1/queries/${ws}/${query.id}`, "PATCH", { version: 1, name: "late" });
  expect(stale.status).toBe(409);
  const staleBody = (await stale.json()) as { message: string; data: { code: string } };
  expect(staleBody.message).toContain("changed since you opened it");
  expect(staleBody.data.code).toBe("version_conflict");

  const taken = await send(`/api/v1/queries/${ws}`, "POST", { name: "errors V2", query: errorsQuery });
  expect(taken.status).toBe(409);
  expect(((await taken.json()) as { data: { code: string } }).data.code).toBe("name_taken");
});

test("an edit records who made it", async () => {
  const { env, ada, ws, send } = await signedIn();
  const bob = await testMember(env, app, { email: "bob@example.com", workspace: ada.workspace });
  const query = (await (await send(`/api/v1/queries/${ws}`, "POST", { name: "Errors", query: errorsQuery })).json()) as { id: string };
  const edited = (await (await bob.send(`/api/v1/queries/${ws}/${query.id}`, "PATCH", { version: 1, name: "Errors!" })).json()) as { createdBy: string; lastEditedBy: string };
  expect(edited).toMatchObject({ createdBy: ada.user.id, lastEditedBy: bob.user.id });
});

test("an API key can read and change its workspace's library", async () => {
  const { call, send, ws } = await signedIn();
  await send(`/api/v1/queries/${ws}`, "POST", { name: "Errors", query: errorsQuery });
  const { secret } = (await (await send(`/api/v1/api-keys/${ws}`, "POST", { name: "agent" })).json()) as { secret: string };
  const bearer = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
  const list = await call(`/api/v1/queries/${ws}`, { headers: bearer });
  expect(list.status).toBe(200);
  expect(((await list.json()) as { queries: unknown[] }).queries).toHaveLength(1);
  expect((await call(`/api/v1/queries/${ws}`, { method: "POST", headers: bearer, body: JSON.stringify({ name: "x", query: errorsQuery }) })).status).toBe(201);
  expect((await call(`/api/v1/dashboards/${ws}`, { headers: {} })).status).toBe(401);
});

test("the OpenAPI document describes the library routes", async () => {
  const { call } = await signedIn();
  const doc = (await (await call("/api/openapi.json")).json()) as { paths: Record<string, unknown> };
  expect(Object.keys(doc.paths)).toEqual(
    expect.arrayContaining(["/api/v1/queries/{workspaceId}", "/api/v1/queries/{workspaceId}/{id}", "/api/v1/dashboards/{workspaceId}", "/api/v1/dashboards/{workspaceId}/{id}"]),
  );
});

test("deleted queries and dashboards disappear, and a deleted query's name can be used again", async () => {
  const { send, ws } = await signedIn();
  const query = (await (await send(`/api/v1/queries/${ws}`, "POST", { name: "Errors", query: errorsQuery })).json()) as { id: string };
  const dashboard = (await (await send(`/api/v1/dashboards/${ws}`, "POST", { name: "Overview" })).json()) as { id: string };
  expect((await send(`/api/v1/queries/${ws}/${query.id}`, "DELETE")).status).toBe(200);
  expect((await send(`/api/v1/queries/${ws}/${query.id}`, "DELETE")).status).toBe(404);
  expect((await send(`/api/v1/queries/${ws}/${query.id}`, "PATCH", { version: 1, name: "Back" })).status).toBe(404);
  expect(((await (await send(`/api/v1/queries/${ws}`)).json()) as { queries: unknown[] }).queries).toEqual([]);
  const again = await send(`/api/v1/queries/${ws}`, "POST", { name: "errors", query: errorsQuery });
  expect(again.status).toBe(201);
  expect(Object.keys((await again.json()) as object)).not.toContain("deletedAt");

  expect((await send(`/api/v1/dashboards/${ws}/${dashboard.id}`, "DELETE")).status).toBe(200);
  expect((await send(`/api/v1/dashboards/${ws}/${dashboard.id}`)).status).toBe(404);
  expect(((await (await send(`/api/v1/dashboards/${ws}`)).json()) as { dashboards: unknown[] }).dashboards).toEqual([]);
});

import { expect, test } from "bun:test";
import { PermissionScopes } from "@loglane/store/permissions";
import { app } from "../app";
import type { Bindings } from "../bindings";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";
import { parseDuration, resolveShareWindow, SHARE_MAX_RANGE_MS } from "./shares";

const query = { view: "calculations", calculations: [{ operator: "count" }], filters: [{ key: "secret.field", type: "string", operation: "=", value: "hush" }] };

async function setup(extra: Partial<Bindings> = {}) {
  const env = testEnv(extra);
  const call = (path: string, init: RequestInit = {}) => app.request(`https://logs.example.com${path}`, init, env, testCtx);
  const ada = await testMember(env, app);
  const ws = ada.workspace.id;
  const send = ada.send;
  const dashboard = (await (
    await send(`/api/v1/dashboards/${ws}`, "POST", {
      name: "API",
      description: "Requests",
      widgets: [
        { title: "Requests", query, type: "timeseries", width: 6 },
        { title: "Total", query, type: "statistic", width: 4 },
      ],
    })
  ).json()) as { id: string; widgets: Array<{ id: string }> };
  return { env, call, send, dashboard, ada, ws };
}

type ShareBody = { id: string; path: string; widgetId: string | null; createdBy: string | null; lastEditedBy: string | null };

test("an owner turns a link on, reads it back, rotates it and turns it off", async () => {
  const { call, send, dashboard, ws } = await setup();
  const base = `/api/v1/dashboards/${ws}/${dashboard.id}/shares`;
  const created = await send(base, "POST", {});
  expect(created.status).toBe(201);
  const share = (await created.json()) as ShareBody;
  expect(share.path).toMatch(/^\/share\/lls_/);
  const again = await send(base, "POST", {});
  expect(again.status).toBe(200);
  expect(((await again.json()) as ShareBody).path).toBe(share.path);

  const listed = (await (await send(base, "GET")).json()) as { shares: ShareBody[] };
  expect(listed.shares.map((entry) => entry.path)).toEqual([share.path]);

  const token = share.path.slice("/share/".length);
  expect((await call(`/api/public/shares/${token}`)).status).toBe(200);

  const rotated = (await (await send(`${base}/${share.id}/rotate`, "POST")).json()) as ShareBody;
  expect(rotated.path).not.toBe(share.path);
  expect((await call(`/api/public/shares/${token}`)).status).toBe(404);

  expect((await send(`${base}/${rotated.id}`, "DELETE")).status).toBe(200);
  expect((await call(`/api/public/shares/${rotated.path.slice(7)}`)).status).toBe(404);
  expect((await send(`${base}/${rotated.id}`, "DELETE")).status).toBe(404);
});

test("owner routes need a session or an API key with the dashboards scopes, in the dashboard's workspace", async () => {
  const { env, call, send, dashboard, ada, ws } = await setup();
  const base = `/api/v1/dashboards/${ws}/${dashboard.id}/shares`;
  await send(base, "POST", {});
  expect((await call(base)).status).toBe(401);
  expect((await call(base, { method: "POST", body: "{}", headers: { "content-type": "application/json" } })).status).toBe(401);
  const key = async (scopes: string[]) => ((await (await ada.send(`/api/v1/api-keys/${ws}`, "POST", { name: "agent", scopes })).json()) as { secret: string }).secret;
  const bearer = (secret: string) => ({ authorization: `Bearer ${secret}`, "content-type": "application/json" });
  const full = await key([PermissionScopes.DASHBOARDS_READ, PermissionScopes.DASHBOARDS_WRITE]);
  expect((await call(base, { headers: bearer(full) })).status).toBe(200);
  expect((await call(base, { method: "POST", headers: bearer(full), body: "{}" })).status).toBe(200);
  const readOnly = await key([PermissionScopes.DASHBOARDS_READ]);
  expect((await call(base, { headers: bearer(readOnly) })).status).toBe(200);
  expect((await call(base, { method: "POST", headers: bearer(readOnly), body: "{}" })).status).toBe(403);

  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const denied = await bob.send(base);
  expect(denied.status).toBe(403);
  expect(((await denied.json()) as { message: string }).message).toBe("Workspace not found");
  // Bob's own workspace does not hold Ada's dashboard.
  expect((await bob.send(`/api/v1/dashboards/${bob.workspace.id}/${dashboard.id}/shares`, "POST", {})).status).toBe(404);
});

test("links record who made and changed them, and a rotated link is the rotator's", async () => {
  const { env, send, dashboard, ada, ws } = await setup();
  const bob = await testMember(env, app, { email: "bob@example.com", workspace: ada.workspace });
  const base = `/api/v1/dashboards/${ws}/${dashboard.id}/shares`;
  const share = (await (await send(base, "POST", {})).json()) as ShareBody;
  expect(share).toMatchObject({ createdBy: ada.user.id, lastEditedBy: ada.user.id });
  const edited = (await (await bob.send(`${base}/${share.id}`, "PATCH", { expiresAt: Date.now() + 86_400_000 })).json()) as ShareBody;
  expect(edited).toMatchObject({ createdBy: ada.user.id, lastEditedBy: bob.user.id });
  const rotated = (await (await bob.send(`${base}/${share.id}/rotate`, "POST")).json()) as ShareBody;
  expect(rotated).toMatchObject({ createdBy: bob.user.id, lastEditedBy: bob.user.id });
});

test("a public token resolves in its own workspace only, through the index", async () => {
  const { env, call, send, dashboard, ws } = await setup();
  const share = (await (await send(`/api/v1/dashboards/${ws}/${dashboard.id}/shares`, "POST", {})).json()) as ShareBody;
  const token = share.path.slice(7);
  const row = await env.DO_INDEX.prepare("select workspace_id, kind from public_links").first<{ workspace_id: string; kind: string }>();
  expect(row).toEqual({ workspace_id: ws, kind: "share" });
  expect((await call(`/api/public/shares/${token}`)).status).toBe(200);
  // A token the index does not know is a 404, even if some workspace held it.
  await env.DO_INDEX.prepare("delete from public_links").run();
  expect((await call(`/api/public/shares/${token}`)).status).toBe(404);
});

test("turning a link on, changing, rotating and revoking it, and every public view, are internal events without the token", async () => {
  const { env, call, send, dashboard, ws, ada } = await setup();
  const base = `/api/v1/dashboards/${ws}/${dashboard.id}/shares`;
  const share = (await (await send(base, "POST", {})).json()) as ShareBody;
  await send(base, "POST", {}); // the same link again: nothing new happened
  await send(`${base}/${share.id}`, "PATCH", { expiresAt: Date.now() + 86_400_000 });
  const rotated = (await (await send(`${base}/${share.id}/rotate`, "POST")).json()) as ShareBody;
  const token = rotated.path.slice("/share/".length);
  await call(`/api/public/shares/${token}`);
  await call(`/api/public/shares/${token}/widgets/${dashboard.widgets[0]?.id}/data?last=1h`);
  await send(`${base}/${rotated.id}`, "DELETE");

  const events = await sentEvents(env, "dashboard_share.created", "dashboard_share.updated", "dashboard_share.rotated", "dashboard_share.viewed", "dashboard_share.deleted");
  expect(events.map((event) => event.type)).toEqual([
    "dashboard_share.created",
    "dashboard_share.updated",
    "dashboard_share.rotated",
    "dashboard_share.viewed",
    "dashboard_share.viewed",
    "dashboard_share.deleted",
  ]);
  for (const event of events) expect(event.workspaceId).toBe(ws);
  expect(events[0]).toMatchObject({
    origin: "web",
    actor: { type: "user", id: ada.user.id },
    resource: { type: "dashboard_share", id: share.id },
    data: { share: { dashboardId: dashboard.id } },
  });
  expect(events[3]).toMatchObject({ origin: "public", actor: { type: "anonymous" }, data: { dashboardId: dashboard.id, widgetId: null } });
  expect(events[4]?.data).toMatchObject({ widgetId: dashboard.widgets[0]?.id });
  const serialized = JSON.stringify(events);
  for (const path of [share.path, rotated.path]) expect(serialized).not.toContain(path.slice("/share/".length));
  expect(serialized).not.toContain('"path"');
});

test("the public view shows names and layout, never the queries", async () => {
  const { call, send, dashboard, ws } = await setup();
  const share = (await (await send(`/api/v1/dashboards/${ws}/${dashboard.id}/shares`, "POST", {})).json()) as ShareBody;
  const response = await call(`/api/public/shares/${share.path.slice(7)}`);
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  const text = await response.text();
  expect(text).not.toContain("secret.field");
  expect(text).not.toContain("calculations");
  const view = JSON.parse(text) as { kind: string; name: string; widgets: Array<{ id: string; type: string }> };
  expect(view.kind).toBe("dashboard");
  expect(view.name).toBe("API");
  expect(view.widgets.map((widget) => widget.type)).toEqual(["timeseries", "statistic"]);
});

test("a widget link serves only its widget; bad tokens and bad windows are refused", async () => {
  const { call, send, dashboard, ws } = await setup();
  const [first, second] = dashboard.widgets as [{ id: string }, { id: string }];
  const embed = (await (await send(`/api/v1/dashboards/${ws}/${dashboard.id}/shares`, "POST", { widgetId: first.id })).json()) as ShareBody;
  const token = embed.path.slice(7);
  const view = (await (await call(`/api/public/shares/${token}`)).json()) as { kind: string; name: string; widgets: unknown[] };
  expect(view).toMatchObject({ kind: "widget", name: "Requests" });
  expect(view.widgets).toHaveLength(1);

  expect((await call(`/api/public/shares/${token}/widgets/${second.id}/data?last=1h`)).status).toBe(404);
  expect((await call(`/api/public/shares/lls_${"x".repeat(32)}/widgets/${first.id}/data`)).status).toBe(404);
  expect((await call("/api/public/shares/garbage")).status).toBe(404);
  expect((await call(`/api/public/shares/${token}/widgets/${first.id}/data?last=31d`)).status).toBe(400);
  expect((await call(`/api/public/shares/${token}/widgets/${first.id}/data?last=soon`)).status).toBe(400);
  expect((await call(`/api/public/shares/${token}/widgets/${first.id}/data?from=10&to=5`)).status).toBe(400);
  expect((await call(`/api/public/shares/${token}/widgets/${first.id}/data?from=1&to=${Date.now() + 86_400_000}`)).status).toBe(400);

  // Without a query store the query fails, and the viewer is not told why.
  const failed = await call(`/api/public/shares/${token}/widgets/${first.id}/data?last=1h`);
  expect(failed.status).toBe(502);
  expect(await failed.json()).toEqual({ message: "This chart could not be loaded." });

  // Deleting the dashboard kills its links.
  const dashboardNow = (await (await send(`/api/v1/dashboards/${ws}/${dashboard.id}`, "GET")).json()) as { id: string };
  expect((await send(`/api/v1/dashboards/${ws}/${dashboardNow.id}`, "DELETE")).status).toBe(200);
  expect((await call(`/api/public/shares/${token}`)).status).toBe(404);
});

test("a list widget is stored as a list, cannot be embedded, and serves no events on a dashboard link", async () => {
  const { call, send, ws } = await setup();
  const created = (await (
    await send(`/api/v1/dashboards/${ws}`, "POST", {
      name: "Lists",
      widgets: [
        // The type follows the query: a non-calculation view is a list, whatever was sent.
        { title: "Latest traces", query: { view: "traces" }, type: "timeseries", width: 12 },
        { title: "Count", query, type: "list", width: 6 },
      ],
    })
  ).json()) as { id: string; widgets: Array<{ id: string; type: string }> };
  expect(created.widgets.map((widget) => widget.type)).toEqual(["list", "timeseries"]);
  const list = created.widgets[0] as { id: string };

  expect((await send(`/api/v1/dashboards/${ws}/${created.id}/shares`, "POST", { widgetId: list.id })).status).toBe(400);
  const share = (await (await send(`/api/v1/dashboards/${ws}/${created.id}/shares`, "POST", {})).json()) as ShareBody;
  const token = share.path.slice(7);
  const view = (await (await call(`/api/public/shares/${token}`)).json()) as { widgets: Array<{ type: string }> };
  expect(view.widgets.map((widget) => widget.type)).toEqual(["list", "timeseries"]);
  expect((await call(`/api/public/shares/${token}/widgets/${list.id}/data?last=1h`)).status).toBe(403);
});

test("public requests are rate limited when the limiter is bound, and go on when it fails", async () => {
  let allow = true;
  const keys: string[] = [];
  const limiter = {
    limit: async ({ key }: { key: string }) => {
      keys.push(key);
      if (allow === null) throw new Error("down");
      return { success: allow };
    },
  } as unknown as RateLimit;
  const { call, send, dashboard, ws } = await setup({ SHARE_RATE_LIMITER: limiter });
  const share = (await (await send(`/api/v1/dashboards/${ws}/${dashboard.id}/shares`, "POST", {})).json()) as ShareBody;
  const path = `/api/public/shares/${share.path.slice(7)}`;
  expect((await call(path, { headers: { "cf-connecting-ip": "203.0.113.9" } })).status).toBe(200);
  expect(keys[0]).toMatch(/^203\.0\.113\.9:[0-9a-f]{16}$/);
  allow = false;
  expect((await call(path)).status).toBe(429);
  allow = null as unknown as boolean;
  expect((await call(path)).status).toBe(200);
});

test("the viewer's window is checked, rounded to the cache step, and the stored default is clamped", () => {
  const now = Date.UTC(2026, 0, 10, 12, 0, 17);
  const rounded = Date.UTC(2026, 0, 10, 12, 0, 0);
  expect(parseDuration("1h")).toBe(3_600_000);
  expect(parseDuration("7d")).toBe(7 * 86_400_000);
  expect(parseDuration("900000")).toBe(900_000);
  expect(parseDuration("0h")).toBeNull();
  expect(parseDuration("1w")).toBeNull();
  expect(resolveShareWindow({ last: "1h" }, null, now)).toEqual({ from: rounded - 3_600_000, to: rounded });
  expect(resolveShareWindow({}, null, now)).toEqual({ from: rounded - 3_600_000, to: rounded });
  expect(resolveShareWindow({}, { kind: "relative", ms: 90 * 86_400_000 }, now)).toEqual({ from: rounded - SHARE_MAX_RANGE_MS, to: rounded });
  expect(resolveShareWindow({ from: String(rounded - 60_000), to: String(rounded) }, null, now)).toEqual({ from: rounded - 60_000, to: rounded });
  expect(() => resolveShareWindow({ from: "1" }, null, now)).toThrow();
  expect(() => resolveShareWindow({ from: "1", to: String(now) }, null, now)).toThrow();
});

test("deleting a dashboard turns its public links off", async () => {
  const { call, send, dashboard, ws } = await setup();
  const share = (await (await send(`/api/v1/dashboards/${ws}/${dashboard.id}/shares`, "POST", {})).json()) as ShareBody;
  const token = share.path.slice("/share/".length);
  expect((await call(`/api/public/shares/${token}`)).status).toBe(200);
  expect((await send(`/api/v1/dashboards/${ws}/${dashboard.id}`, "DELETE")).status).toBe(200);
  expect((await call(`/api/public/shares/${token}`)).status).toBe(404);
  expect(((await (await send(`/api/v1/dashboards/${ws}/${dashboard.id}/shares`, "GET")).json()) as { shares: unknown[] }).shares).toEqual([]);
});

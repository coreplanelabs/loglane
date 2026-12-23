import { expect, test } from "bun:test";
import { getAlertStub } from "@loglane/durable-alerts/stub";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { fakeAlertNamespace } from "../../../packages/durable-alerts/test/fake-namespace";
import { fakeWorkspaceNamespace } from "../../../packages/durable-workspaces/test/fake-namespace";
import { createUser } from "@loglane/store/users";
import { createWorkspace, softDeleteWorkspace } from "@loglane/store/workspaces";
import { testD1 } from "../../../packages/store/test/d1";
import { handleHeartbeat, matchHeartbeat } from "./heartbeat";

const req = (url: string, method = "GET") => new Request(url, { method });

function heartbeatEnv() {
  const DO_INDEX = testD1("drizzle-index");
  const DurableAlert = fakeAlertNamespace();
  return { DB: testD1(), DO_INDEX, DurableWorkspace: fakeWorkspaceNamespace({ DO_INDEX }) as never, DurableAlert: DurableAlert as never, alertObjects: DurableAlert };
}

test("heartbeat URLs match on the events host and under /events or /hb elsewhere", () => {
  expect(matchHeartbeat(req("https://events.logs.example.com/hb/hb_abcdefgh123"))).toEqual({ token: "hb_abcdefgh123", fail: false });
  expect(matchHeartbeat(req("https://events.logs.example.com/hb/hb_abcdefgh123/fail"))).toEqual({ token: "hb_abcdefgh123", fail: true });
  expect(matchHeartbeat(req("http://localhost:8788/events/hb/hb_abcdefgh123/"))).toEqual({ token: "hb_abcdefgh123", fail: false });
  expect(matchHeartbeat(req("https://loglane-ingest.me.workers.dev/hb/hb_abcdefgh123/fail", "POST"))).toEqual({ token: "hb_abcdefgh123", fail: true });
  expect(matchHeartbeat(req("https://otel.logs.example.com/hb/hb_abcdefgh123"))).toBeNull();
  expect(matchHeartbeat(req("https://events.logs.example.com/v1/hb"))).toBeNull();
  expect(matchHeartbeat(req("https://events.logs.example.com/hb/short"))).toBeNull();
  expect(matchHeartbeat(req("https://events.logs.example.com/hb/hb_abcdefgh123/other"))).toBeNull();
});

test("a ping reaches the heartbeat's own object; unknown, removed and disabled monitors get a 404", async () => {
  const env = heartbeatEnv();
  const user = await createUser(env, { email: "ada@example.com", source: "email", emailVerified: true, name: "Ada" });
  const { id: ws } = await createWorkspace(env, { name: "Acme", slug: "acme", ownerId: user.id });
  const workspace = getWorkspaceStub(env, ws);
  const hb = await workspace.alerts.createHeartbeat({ name: "Backup", intervalSeconds: 3600, createdBy: "usr_1" });
  const object = getAlertStub(env, ws, hb.id);
  await object.configure({ kind: "heartbeat", workspaceId: ws, heartbeat: hb });
  const url = `https://events.logs.example.com/hb/${hb.token}`;

  const up = await handleHeartbeat(req(url), env, { token: hb.token, fail: false });
  expect(up.status).toBe(200);
  expect(await up.json()).toEqual({ ok: true, status: "up" });
  expect(await object.getState()).toMatchObject({ heartbeat: { status: "up", lastPingAt: expect.any(Number) } });
  // Nothing queued for a pending monitor coming up.
  expect(env.alertObjects.ticks).toEqual([]);

  const down = await handleHeartbeat(req(`${url}/fail`, "POST"), env, { token: hb.token, fail: true });
  expect(await down.json()).toEqual({ ok: true, status: "down" });
  // A fail ping queues an evaluation straight away.
  expect(env.alertObjects.ticks).toMatchObject([{ workspaceId: ws, alertId: hb.id, kind: "heartbeat" }]);

  expect((await handleHeartbeat(req(url, "DELETE"), env, { token: hb.token, fail: false })).status).toBe(405);
  expect((await handleHeartbeat(req(url), env, { token: "hb_nottherealtoken", fail: false })).status).toBe(404);
  const disabled = await workspace.alerts.updateHeartbeat(hb.id, { version: 1, enabled: false, editedBy: "usr_1" });
  await object.configure({ kind: "heartbeat", workspaceId: ws, heartbeat: disabled });
  expect((await handleHeartbeat(req(url), env, { token: hb.token, fail: false })).status).toBe(404);
  const enabled = await workspace.alerts.updateHeartbeat(hb.id, { version: 2, enabled: true, editedBy: "usr_1" });
  await object.configure({ kind: "heartbeat", workspaceId: ws, heartbeat: enabled });
  expect((await handleHeartbeat(req(url), env, { token: hb.token, fail: false })).status).toBe(200);
  // A deleted workspace's URLs stop working with it.
  await softDeleteWorkspace(env, ws, user.id);
  expect((await handleHeartbeat(req(url), env, { token: hb.token, fail: false })).status).toBe(404);
  await workspace.alerts.deleteHeartbeat(hb.id, "usr_1");
  await object.remove();
  expect((await handleHeartbeat(req(url), env, { token: hb.token, fail: false })).status).toBe(404);
});

test("pings are rate limited per token when a limiter is bound", async () => {
  const env = { ...heartbeatEnv(), TOKEN_RATE_LIMITER: { limit: async () => ({ success: false }) } as unknown as RateLimit };
  const res = await handleHeartbeat(req("https://events.x/hb/hb_abcdefgh123"), env, { token: "hb_abcdefgh123", fail: false });
  expect(res.status).toBe(429);
});

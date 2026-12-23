import { expect, test } from "bun:test";
import { PermissionScopes } from "@loglane/store/permissions";
import { app } from "../app";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";
import { DEFAULT_MARKER_WINDOW_MS, markerWindow } from "./markers";

type MarkerBody = { id: string; name: string; startTime: number; endTime: number | null; createdBy: string; lastEditedBy: string; version: number; metadata: unknown };

async function signedIn() {
  const env = testEnv();
  const ada = await testMember(env, app);
  const ws = ada.workspace.id;
  const call = (path: string, init: RequestInit = {}) => app.request(`https://logs.example.com${path}`, init, env, testCtx);
  return { env, ada, ws, call, send: ada.send };
}

test("the window is last, from..to, or the last day", () => {
  expect(markerWindow({ last: 1000 }, 5000)).toEqual({ from: 4000, to: 5000 });
  expect(markerWindow({ from: 1, to: 2 })).toEqual({ from: 1, to: 2 });
  expect(markerWindow({}, DEFAULT_MARKER_WINDOW_MS + 10)).toEqual({ from: 10, to: DEFAULT_MARKER_WINDOW_MS + 10 });
  expect(() => markerWindow({ from: 1 })).toThrow();
  expect(() => markerWindow({ from: 2, to: 1 })).toThrow();
});

test("someone in the console creates, lists, edits and deletes a marker", async () => {
  const { send, ws, ada } = await signedIn();
  const created = await send(`/api/v1/markers/${ws}`, "POST", { name: "Deploy api", type: "deployment", service: "api", startTime: 1_000, metadata: { commit: "abc" } });
  expect(created.status).toBe(201);
  const { marker } = (await created.json()) as { marker: MarkerBody };
  expect(marker).toMatchObject({ name: "Deploy api", startTime: 1_000, endTime: null, createdBy: ada.user.id, version: 1, metadata: { commit: "abc" } });
  expect(marker.id).toMatch(/^mrk_/);

  await send(`/api/v1/markers/${ws}`, "POST", { name: "Outage", type: "incident", startTime: 500, endTime: 1_500 });
  await send(`/api/v1/markers/${ws}`, "POST", { name: "Old", startTime: 10 });
  const list = (await (await send(`/api/v1/markers/${ws}?from=900&to=2000`)).json()) as { markers: MarkerBody[] };
  expect(list.markers.map((m) => m.name)).toEqual(["Deploy api", "Outage"]);
  const filtered = (await (await send(`/api/v1/markers/${ws}?from=0&to=2000&type=incident`)).json()) as { markers: MarkerBody[] };
  expect(filtered.markers.map((m) => m.name)).toEqual(["Outage"]);

  const got = await send(`/api/v1/markers/${ws}/${marker.id}`);
  expect(((await got.json()) as { marker: MarkerBody }).marker.id).toBe(marker.id);

  const edited = await send(`/api/v1/markers/${ws}/${marker.id}`, "PATCH", { version: 1, name: "Deploy api v2", endTime: 2_000 });
  expect(edited.status).toBe(200);
  expect(((await edited.json()) as { marker: MarkerBody }).marker).toMatchObject({ name: "Deploy api v2", endTime: 2_000, version: 2 });

  const stale = await send(`/api/v1/markers/${ws}/${marker.id}`, "PATCH", { version: 1, name: "stale" });
  expect(stale.status).toBe(409);
  expect(((await stale.json()) as { data: { code: string } }).data.code).toBe("version_conflict");

  expect((await send(`/api/v1/markers/${ws}/${marker.id}`, "DELETE")).status).toBe(204);
  expect((await send(`/api/v1/markers/${ws}/${marker.id}`)).status).toBe(404);
  expect((await send(`/api/v1/markers/${ws}/${marker.id}`, "DELETE")).status).toBe(404);
});

test("creating, changing and deleting a marker are internal events; an API key's are the key's", async () => {
  const { env, ws, call, send, ada } = await signedIn();
  const { marker } = (await (await send(`/api/v1/markers/${ws}`, "POST", { name: "Deploy api", startTime: 1_000 })).json()) as { marker: MarkerBody };
  await send(`/api/v1/markers/${ws}/${marker.id}`, "PATCH", { version: 1, name: "Deploy api v2" });
  await send(`/api/v1/markers/${ws}/${marker.id}`, "DELETE");
  const { secret } = (await (await send(`/api/v1/api-keys/${ws}`, "POST", { name: "ci" })).json()) as { secret: string };
  await call(`/api/v1/markers/${ws}`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "Deploy web" }),
  });

  const events = await sentEvents(env, "marker.created", "marker.updated", "marker.deleted");
  expect(events.map((event) => event.type)).toEqual(["marker.created", "marker.updated", "marker.deleted", "marker.created"]);
  expect(events[0]).toMatchObject({ workspaceId: ws, origin: "web", actor: { type: "user", id: ada.user.id }, resource: { type: "marker", id: marker.id } });
  expect(events[1]?.data).toMatchObject({ marker: { name: "Deploy api v2" } });
  expect(events[3]).toMatchObject({ workspaceId: ws, origin: "api", actor: { type: "api_key", id: expect.stringMatching(/^key_/), userId: ada.user.id } });
});

test("bad input is refused with a 400", async () => {
  const { send, ws } = await signedIn();
  expect((await send(`/api/v1/markers/${ws}`, "POST", {})).status).toBe(400);
  expect((await send(`/api/v1/markers/${ws}`, "POST", { name: "x", startTime: 20, endTime: 10 })).status).toBe(400);
  expect((await send(`/api/v1/markers/${ws}`, "POST", { name: "x", url: "not a url" })).status).toBe(400);
  expect((await send(`/api/v1/markers/${ws}?from=10`)).status).toBe(400);
  expect((await send(`/api/v1/markers/${ws}`, "POST", { name: "x", startTime: "yesterday-ish" })).status).toBe(400);
});

test("times can be ISO 8601 strings, as a CI step sends them", async () => {
  const { send, ws } = await signedIn();
  const created = await send(`/api/v1/markers/${ws}`, "POST", { name: "Outage", startTime: "2026-12-07T10:00:00Z", endTime: "2026-12-07T10:30:00.000Z" });
  expect(created.status).toBe(201);
  const { marker } = (await created.json()) as { marker: MarkerBody };
  expect(marker.startTime).toBe(Date.parse("2026-12-07T10:00:00Z"));
  expect(marker.endTime).toBe(Date.parse("2026-12-07T10:30:00Z"));
});

test("CI creates a marker with an API key, recorded as the key's owner; no credentials get a 401", async () => {
  const { ws, call, send, ada } = await signedIn();
  const { secret } = (await (await send(`/api/v1/api-keys/${ws}`, "POST", { name: "github-actions" })).json()) as { secret: string };
  const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
  const created = await call(`/api/v1/markers/${ws}`, { method: "POST", headers, body: JSON.stringify({ name: "Deploy web", type: "deployment" }) });
  expect(created.status).toBe(201);
  const { marker } = (await created.json()) as { marker: MarkerBody };
  expect(marker.createdBy).toBe(ada.user.id);
  expect(Math.abs(marker.startTime - Date.now())).toBeLessThan(5_000);
  const list = (await (await call(`/api/v1/markers/${ws}?last=60000`, { headers })).json()) as { markers: MarkerBody[] };
  expect(list.markers.map((m) => m.id)).toEqual([marker.id]);
  expect((await call(`/api/v1/markers/${ws}`)).status).toBe(401);
});

test("a key without markers:write cannot create one, and another workspace answers 403", async () => {
  const { env, ws, call, send } = await signedIn();
  const { secret } = (await (await send(`/api/v1/api-keys/${ws}`, "POST", { name: "ro", scopes: [PermissionScopes.MARKERS_READ] })).json()) as { secret: string };
  const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
  expect((await call(`/api/v1/markers/${ws}`, { headers })).status).toBe(200);
  expect((await call(`/api/v1/markers/${ws}`, { method: "POST", headers, body: JSON.stringify({ name: "Deploy" }) })).status).toBe(403);
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const denied = await bob.send(`/api/v1/markers/${ws}`, "POST", { name: "Sneaky" });
  expect(denied.status).toBe(403);
  expect(((await denied.json()) as { message: string }).message).toBe("Workspace not found");
});

test("an edit by another member records them as the last editor", async () => {
  const { env, ws, ada, send } = await signedIn();
  const bob = await testMember(env, app, { email: "bob@example.com", workspace: ada.workspace });
  const { marker } = (await (await send(`/api/v1/markers/${ws}`, "POST", { name: "Deploy" })).json()) as { marker: MarkerBody };
  const edited = (await (await bob.send(`/api/v1/markers/${ws}/${marker.id}`, "PATCH", { version: 1, name: "Deploy!" })).json()) as { marker: MarkerBody };
  expect(edited.marker).toMatchObject({ createdBy: ada.user.id, lastEditedBy: bob.user.id });
});

test("release fields go in and come out, filter the list, and the previous marker is found", async () => {
  const { send, ws } = await signedIn();
  const deploy = (name: string, startTime: number, extra: Record<string, unknown> = {}) =>
    send(`/api/v1/markers/${ws}`, "POST", { name, startTime, type: "deployment", service: "api", environment: "production", ...extra });
  const first = (await (await deploy("v1", 1_000, { release: "v1", commit: "aaa111", repository: "acme/api", status: "succeeded", source: "cli" })).json()) as {
    marker: MarkerBody & Record<string, unknown>;
  };
  expect(first.marker).toMatchObject({ release: "v1", commit: "aaa111", repository: "acme/api", status: "succeeded", source: "cli", tags: [] });
  await deploy("staging", 1_500, { environment: "staging", status: "failed" });
  const created = await deploy("v2", 2_000, { release: "v2", commit: "bbb222", ref: "main", author: "octocat", source: "github-actions", tags: ["eu", "eu"] });
  expect(created.status).toBe(201);
  const { marker } = (await created.json()) as { marker: MarkerBody & Record<string, unknown> };
  expect(marker).toMatchObject({ ref: "main", author: "octocat", tags: ["eu"], status: null });

  const names = async (query: string) => ((await (await send(`/api/v1/markers/${ws}?from=0&to=3000&${query}`)).json()) as { markers: MarkerBody[] }).markers.map((m) => m.name);
  expect(await names("environment=production")).toEqual(["v2", "v1"]);
  expect(await names("status=failed")).toEqual(["staging"]);
  expect(await names("source=github-actions")).toEqual(["v2"]);
  expect((await send(`/api/v1/markers/${ws}?status=exploded`)).status).toBe(400);

  const previous = (await (await send(`/api/v1/markers/${ws}/${marker.id}/previous`)).json()) as { marker: MarkerBody | null };
  expect(previous.marker?.name).toBe("v1");
  const anyEnv = (await (await send(`/api/v1/markers/${ws}/${marker.id}/previous?environment=any`)).json()) as { marker: MarkerBody | null };
  expect(anyEnv.marker?.name).toBe("staging");
  const none = (await (await send(`/api/v1/markers/${ws}/${first.marker.id}/previous`)).json()) as { marker: MarkerBody | null };
  expect(none.marker).toBeNull();
  expect((await send(`/api/v1/markers/${ws}/mrk_missing/previous`)).status).toBe(404);

  const edited = await send(`/api/v1/markers/${ws}/${marker.id}`, "PATCH", { version: 1, status: "rolled_back", tags: null });
  expect(((await edited.json()) as { marker: Record<string, unknown> }).marker).toMatchObject({ status: "rolled_back", tags: [], release: "v2" });
  expect((await send(`/api/v1/markers/${ws}`, "POST", { name: "x", status: "done" })).status).toBe(400);
  expect((await send(`/api/v1/markers/${ws}`, "POST", { name: "x", tags: Array.from({ length: 21 }, (_, i) => `t${i}`) })).status).toBe(400);
});

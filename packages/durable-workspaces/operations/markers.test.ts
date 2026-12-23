import { expect, test } from "bun:test";
import { testStore } from "../test/store";
import { createMarker, deleteMarker, getMarker, listMarkers, previousMarker, updateMarker } from "./markers";

test("a marker defaults to a point at the current time and keeps who made it", async () => {
  const env = testStore();
  const before = Date.now();
  const marker = await createMarker(env, { name: "Deploy api v42", type: "deployment", service: "api", createdBy: "ci" });
  expect(marker.id).toMatch(/^mrk_[0-9a-z]{24}$/);
  expect(marker.startTime).toBeGreaterThanOrEqual(before);
  expect(marker.endTime).toBeNull();
  expect(marker.createdBy).toBe("ci");
  expect(marker.version).toBe(1);
  expect(marker).toMatchObject({ environment: null, release: null, repository: null, commit: null, ref: null, author: null, source: null, status: null, tags: [] });
  expect(await getMarker(env, marker.id)).toEqual(marker);
});

test("lists return points in the window and ranges that overlap it, newest first", async () => {
  const env = testStore();
  const make = (name: string, startTime: number, endTime?: number, extra: Record<string, string> = {}) =>
    createMarker(env, { name, startTime, endTime, createdBy: "ui", ...extra });
  await make("before", 100);
  await make("range into window", 500, 1500, { type: "incident" });
  await make("inside", 1200, undefined, { service: "api", type: "deployment" });
  await make("range over window", 50, 5000);
  await make("after", 3000);
  await make("range before", 10, 900);
  const names = async (params: { service?: string; type?: string; limit?: number } = {}) => (await listMarkers(env, { from: 1000, to: 2000, ...params })).map((m) => m.name);
  expect(await names()).toEqual(["inside", "range into window", "range over window"]);
  expect(await names({ service: "api" })).toEqual(["inside"]);
  expect(await names({ type: "incident" })).toEqual(["range into window"]);
  expect(await names({ limit: 1 })).toEqual(["inside"]);
});

test("metadata round-trips, and a range cannot end before it starts", async () => {
  const env = testStore();
  const marker = await createMarker(env, { name: "x", startTime: 10, endTime: 20, metadata: { commit: "abc", pr: 12 }, createdBy: "ui" });
  expect((await getMarker(env, marker.id))?.metadata).toEqual({ commit: "abc", pr: 12 });
  await expect(createMarker(env, { name: "x", startTime: 20, endTime: 10, createdBy: "ui" })).rejects.toMatchObject({ statusCode: 400 });
  await expect(updateMarker(env, marker.id, { version: 1, startTime: 30 })).rejects.toMatchObject({ statusCode: 400 });
  await expect(createMarker(env, { name: "x", metadata: { blob: "a".repeat(20_000) }, createdBy: "ui" })).rejects.toMatchObject({ statusCode: 400 });
});

test("updates check the version, can clear fields, and deletes are final", async () => {
  const env = testStore();
  const marker = await createMarker(env, { name: "Deploy", description: "first", startTime: 10, endTime: 20, createdBy: "ui" });
  const updated = await updateMarker(env, marker.id, { version: 1, name: "Deploy v2", description: null, endTime: null });
  expect(updated).toMatchObject({ name: "Deploy v2", description: null, endTime: null, startTime: 10, version: 2 });
  await expect(updateMarker(env, marker.id, { version: 1, name: "stale" })).rejects.toMatchObject({ statusCode: 409, metadata: { code: "version_conflict", version: 2 } });
  await expect(updateMarker(env, "mrk_missing", { version: 1, name: "x" })).rejects.toMatchObject({ statusCode: 404 });
  await deleteMarker(env, marker.id);
  expect(await getMarker(env, marker.id)).toBeNull();
  await expect(deleteMarker(env, marker.id)).rejects.toMatchObject({ statusCode: 404 });
});

test("release fields round-trip, can be changed and cleared, and filter lists", async () => {
  const env = testStore();
  const fields = {
    environment: "production",
    release: "v1.4.2",
    repository: "acme/api",
    commit: "abc1234",
    ref: "main",
    author: "octocat",
    source: "github-actions",
    status: "succeeded" as const,
    tags: ["canary", "eu"],
  };
  const marker = await createMarker(env, { name: "Deploy", startTime: 1_000, createdBy: "ci", ...fields });
  expect(marker).toMatchObject(fields);
  expect(await getMarker(env, marker.id)).toEqual(marker);
  await createMarker(env, { name: "Staging", startTime: 1_100, environment: "staging", status: "failed", source: "cli", createdBy: "ci" });

  const names = async (params: { environment?: string; status?: "failed" | "succeeded"; source?: string }) =>
    (await listMarkers(env, { from: 0, to: 2_000, ...params })).map((m) => m.name);
  expect(await names({ environment: "production" })).toEqual(["Deploy"]);
  expect(await names({ status: "failed" })).toEqual(["Staging"]);
  expect(await names({ source: "github-actions" })).toEqual(["Deploy"]);

  const updated = await updateMarker(env, marker.id, { version: 1, status: "rolled_back", tags: null, commit: null });
  expect(updated).toMatchObject({ status: "rolled_back", tags: [], commit: null, release: "v1.4.2", environment: "production" });
});

test("the previous marker is the latest earlier one for the same service and environment", async () => {
  const env = testStore();
  const make = (name: string, startTime: number, extra: { service?: string | null; environment?: string | null } = {}) =>
    createMarker(env, { name, startTime, createdBy: "ci", ...extra });
  await make("api prod old", 100, { service: "api", environment: "production" });
  await make("api prod", 200, { service: "api", environment: "production" });
  await make("api staging", 250, { service: "api", environment: "staging" });
  await make("web prod", 260, { service: "web", environment: "production" });
  await make("global", 270);
  const current = await make("api prod now", 300, { service: "api", environment: "production" });
  await make("api prod later", 400, { service: "api", environment: "production" });

  expect((await previousMarker(env, current))?.name).toBe("api prod");
  expect((await previousMarker(env, current, { anyEnvironment: true }))?.name).toBe("api staging");
  const global = await make("global now", 500);
  expect((await previousMarker(env, global))?.name).toBe("global");
  const first = await make("first", 1, { service: "api", environment: "production" });
  expect(await previousMarker(env, first)).toBeNull();

  // Two markers at the same moment: the one with the smaller id comes first, and neither loops back.
  const a = await make("tie a", 600, { service: "tie" });
  const b = await make("tie b", 600, { service: "tie" });
  const [lower, higher] = a.id < b.id ? [a, b] : [b, a];
  expect((await previousMarker(env, higher))?.id).toBe(lower.id);
  expect(await previousMarker(env, lower)).toBeNull();
});

test("deletes are soft: the row stays, but lists, lookups, edits and the previous marker skip it", async () => {
  const env = testStore();
  const older = await createMarker(env, { name: "older", service: "api", startTime: 100, createdBy: "ci" });
  const deleted = await createMarker(env, { name: "deleted", service: "api", startTime: 200, createdBy: "ci" });
  const current = await createMarker(env, { name: "current", service: "api", startTime: 300, createdBy: "ci" });
  await deleteMarker(env, deleted.id);

  expect(await getMarker(env, deleted.id)).toBeNull();
  expect((await listMarkers(env, { from: 0, to: 1_000 })).map((m) => m.name)).toEqual(["current", "older"]);
  expect((await previousMarker(env, current))?.id).toBe(older.id);
  await expect(updateMarker(env, deleted.id, { version: 1, name: "back" })).rejects.toMatchObject({ statusCode: 404 });
  await expect(deleteMarker(env, deleted.id)).rejects.toMatchObject({ statusCode: 404 });

  const db = env.DB as D1Database;
  const row = await db.prepare("SELECT name, deleted_at FROM markers WHERE id = ?").bind(deleted.id).first<{ name: string; deleted_at: number | null }>();
  expect(row?.name).toBe("deleted");
  expect(row?.deleted_at).toBeGreaterThan(0);
  expect(Object.keys(current)).not.toContain("deletedAt");
});

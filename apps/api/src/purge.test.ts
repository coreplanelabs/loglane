import { expect, test } from "bun:test";
import { getAlertStub } from "@loglane/durable-alerts/stub";
import { sourceMapKey } from "@loglane/core/source-maps";
import { datasetKvKey } from "@loglane/durable-workspaces/operations/dataset-config";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { getWorkspace, WORKSPACE_PURGE_AFTER_MS } from "@loglane/store/workspaces";
import { app } from "./app";
import { configureHeartbeat, configureRule } from "./alerts/objects";
import { runWorkspacePurge } from "./purge";
import { snapshotKey } from "./routes/snapshots";
import { testEnv, testMember } from "./test-env";

// R2 that lists two objects at a time, so a purge has to page.
function memoryBucket(keys: string[]) {
  const store = new Set(keys);
  const bucket = {
    list: async ({ prefix }: { prefix: string }) => {
      const found = [...store].filter((key) => key.startsWith(prefix));
      return { objects: found.slice(0, 2).map((key) => ({ key })), truncated: found.length > 2 };
    },
    delete: async (deleted: string[]) => {
      for (const key of deleted) store.delete(key);
    },
  } as unknown as R2Bucket;
  return { store, bucket };
}

const afterPurge = () => new Date(Date.now() + WORKSPACE_PURGE_AFTER_MS + 1000);

test("a workspace is purged 60 days after it was deleted: its objects, links, snapshots, source maps, settings and slug", async () => {
  const snapshots = memoryBucket([]);
  const sourceMaps = memoryBucket([]);
  const env = testEnv({ SNAPSHOTS: snapshots.bucket, SOURCE_MAPS: sourceMaps.bucket });
  const ada = await testMember(env, app);
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const ws = ada.workspace.id;
  const { alerts, dashboards } = getWorkspaceStub(env, ws);
  const rule = await alerts.createRule({
    name: "Errors",
    query: { view: "calculations", calculations: [{ operator: "count" }] },
    comparator: "gt",
    threshold: 1,
    windowMinutes: 5,
  });
  await configureRule(env, ws, rule);
  const heartbeat = await alerts.createHeartbeat({ name: "Backup", intervalSeconds: 3600 });
  await configureHeartbeat(env, ws, heartbeat);
  await dashboards.createDashboard({ name: "Overview" });
  for (const id of ["1", "2", "3"]) snapshots.store.add(snapshotKey(ws, id));
  snapshots.store.add(snapshotKey(bob.workspace.id, "1"));
  for (const id of [ws, bob.workspace.id]) sourceMaps.store.add(sourceMapKey(id, "1"));
  await env.KV.put(datasetKvKey(ws, "app"), "{}");
  await env.KV.put(datasetKvKey(bob.workspace.id, "app"), "{}");

  expect((await ada.send(`/api/v1/workspaces/${ws}`, "DELETE")).status).toBe(200);
  expect(await runWorkspacePurge(env, new Date())).toEqual({ purged: [], failed: [] });
  expect(await dashboards.listDashboards()).toHaveLength(1);

  expect(await runWorkspacePurge(env, afterPurge())).toEqual({ purged: [ws], failed: [] });
  expect(await getAlertStub(env, ws, rule.id).getState()).toBeNull();
  expect(await getAlertStub(env, ws, heartbeat.id).getState()).toBeNull();
  expect(await getWorkspaceStub(env, ws).dashboards.listDashboards()).toEqual([]);
  expect((await getWorkspaceStub(env, ws).getIdentity()).deletedAt).toBeNumber();
  expect([...snapshots.store]).toEqual([snapshotKey(bob.workspace.id, "1")]);
  expect([...sourceMaps.store]).toEqual([sourceMapKey(bob.workspace.id, "1")]);
  expect(await env.KV.get(datasetKvKey(ws, "app"))).toBeNull();
  expect(await env.KV.get(datasetKvKey(bob.workspace.id, "app"))).toBe("{}");
  expect(await env.DO_INDEX.prepare("SELECT * FROM public_links").all()).toMatchObject({ results: [] });
  expect(await getWorkspace(env, ws, true)).toMatchObject({ slug: `purged-${ws}`, purgedAt: expect.any(Number) });
  expect(await getWorkspace(env, bob.workspace.id)).toMatchObject({ slug: "bob" });
  // Done once.
  expect(await runWorkspacePurge(env, afterPurge())).toEqual({ purged: [], failed: [] });
});

test("a purge that fails is started over by the next run", async () => {
  let down = true;
  const { bucket } = memoryBucket([]);
  const list = bucket.list;
  const env = testEnv({
    SNAPSHOTS: {
      ...bucket,
      list: async (options: R2ListOptions) => {
        if (down) throw new Error("R2 is down");
        return list(options);
      },
    } as R2Bucket,
  });
  const ada = await testMember(env, app);
  await ada.send(`/api/v1/workspaces/${ada.workspace.id}`, "DELETE");
  expect(await runWorkspacePurge(env, afterPurge())).toEqual({ purged: [], failed: [ada.workspace.id] });
  expect(await getWorkspace(env, ada.workspace.id, true)).toMatchObject({ purgedAt: null });
  down = false;
  expect(await runWorkspacePurge(env, afterPurge())).toEqual({ purged: [ada.workspace.id], failed: [] });
});

import { afterEach, expect, test } from "bun:test";
import { MAX_AUTO_DATASETS } from "@loglane/telemetry/datasets";
import { testStore } from "../test/store";
import type { DatasetCacheEnv } from "./dataset-config";
import {
  clearDatasetMemory,
  createDataset,
  datasetKvKey,
  deleteDataset,
  ensureDataset,
  getDataset,
  listDatasets,
  loadDatasetConfig,
  publishDatasetConfig,
  toDatasetConfig,
  updateDataset,
} from "./datasets";

function fakeKv() {
  const data = new Map<string, string>();
  const kv = {
    data,
    reads: 0,
    async get(key: string, options?: { type?: string }) {
      kv.reads++;
      const value = data.get(key);
      if (value === undefined) return null;
      return options?.type === "json" ? JSON.parse(value) : value;
    },
    async put(key: string, value: string) {
      data.set(key, value);
    },
    async delete(key: string) {
      data.delete(key);
    },
  };
  return kv;
}
// The workspace's store, plus a DurableWorkspace namespace whose objects answer `datasets.ensureDataset`
// from that store, as the real object's RPC would.
const env = () => {
  const kv = fakeKv();
  const store = { ...testStore(), KV: kv as unknown as KVNamespace, kv };
  const objects = { idFromName: (name: string) => name, get: () => ({ datasets: { ensureDataset: (slug: string) => ensureDataset(store, slug) } }) };
  return { ...store, DurableWorkspace: objects as unknown as DatasetCacheEnv["DurableWorkspace"] };
};

afterEach(clearDatasetMemory);

test("an event's dataset is created once, with scrubbing on and no rules", async () => {
  const store = testStore();
  const first = await ensureDataset(store, "Prod.API");
  expect(first).toMatchObject({ created: true, dataset: { slug: "prod.api", generated: true, enabled: true, scrub: true, rules: [] } });
  expect(first.dataset?.id).toMatch(/^dst_[0-9a-z]{24}$/);
  expect(await ensureDataset(store, "prod.api")).toMatchObject({ created: false, dataset: { id: first.dataset?.id } });
});

test("auto-created datasets stop at the limit; datasets made in the UI do not count", async () => {
  const store = testStore();
  for (let i = 0; i < MAX_AUTO_DATASETS; i++) await ensureDataset(store, `auto-${i}`);
  expect(await ensureDataset(store, "one-more")).toEqual({ dataset: null, reason: "limit" });
  expect(await ensureDataset(store, "auto-3")).toMatchObject({ created: false });
  await createDataset(store, { slug: "made-by-hand" });
  expect(await ensureDataset(store, "made-by-hand")).toMatchObject({ created: false });
});

test("updates are versioned and rules are validated and given ids", async () => {
  const store = testStore();
  const dataset = await createDataset(store, { slug: "web", scrub: false });
  const next = await updateDataset(store, "web", {
    version: 1,
    rules: [{ id: "", name: "Health checks", enabled: true, when: [{ field: "attribute", key: "http.route", operation: "is", value: "/health" }], action: "drop" }],
  });
  expect(next.version).toBe(2);
  expect(next.rules[0]?.id).toMatch(/^rule_/);
  await expect(updateDataset(store, "web", { version: 1, enabled: false })).rejects.toMatchObject({ statusCode: 409, metadata: { code: "version_conflict" } });
  await expect(updateDataset(store, "web", { version: 2, rules: [{ id: "x", name: "", enabled: true, when: [], action: "extract", pattern: "([" }] })).rejects.toMatchObject({
    statusCode: 400,
    metadata: { code: "invalid_rules" },
  });
  await expect(createDataset(store, { slug: "WEB" })).rejects.toMatchObject({ statusCode: 409 });
  await expect(createDataset(store, { slug: "bad slug" })).rejects.toMatchObject({ statusCode: 400 });
  expect((await listDatasets(store)).map((d) => d.slug)).toEqual([dataset.slug]);
  await deleteDataset(store, "web");
  expect(await getDataset(store, "web")).toBeNull();
});

test("the ingest worker reads through memory, then KV, then the workspace's object, filling each", async () => {
  const e = env();
  const first = await loadDatasetConfig(e, e.workspaceId, "logs", undefined, 1_000);
  expect(first).toMatchObject({ source: "workspace", config: { slug: "logs", scrub: true } });
  // The object's answer filled KV, under a key that names the workspace.
  await Bun.sleep(0);
  expect(e.kv.data.has(datasetKvKey(e.workspaceId, "logs"))).toBe(true);
  expect(datasetKvKey(e.workspaceId, "logs")).toBe(`dataset:${e.workspaceId}:logs`);
  expect(await loadDatasetConfig(e, e.workspaceId, "logs", undefined, 2_000)).toMatchObject({ source: "memory" });
  // Past the memory TTL, KV answers.
  expect(await loadDatasetConfig(e, e.workspaceId, "logs", undefined, 60_000)).toMatchObject({ source: "kv" });
});

test("two workspaces' datasets of the same name are cached apart", async () => {
  const kv = fakeKv();
  const a = { ...env(), KV: kv as unknown as KVNamespace, kv };
  const b = { ...env(), KV: kv as unknown as KVNamespace, kv };
  await createDataset(a, { slug: "logs", scrub: false });
  expect((await loadDatasetConfig(a, a.workspaceId, "logs", undefined, 1_000)).config).toMatchObject({ scrub: false });
  // b's own object answers, not a's cached copy.
  expect(await loadDatasetConfig(b, b.workspaceId, "logs", undefined, 1_000)).toMatchObject({ source: "workspace", config: { scrub: true } });
});

test("a change published to KV is picked up once memory expires", async () => {
  const e = env();
  await loadDatasetConfig(e, e.workspaceId, "logs", undefined, 0);
  const updated = await updateDataset(e, "logs", { version: 1, scrub: false });
  await publishDatasetConfig(e, e.workspaceId, toDatasetConfig(updated));
  expect((await loadDatasetConfig(e, e.workspaceId, "logs", undefined, 1_000)).config?.scrub).toBe(true);
  expect((await loadDatasetConfig(e, e.workspaceId, "logs", undefined, 31_000)).config).toMatchObject({ scrub: false, version: 2 });
});

test("deleting a dataset is soft, and its slug can be created again, by hand or by ingest", async () => {
  const e = env();
  await createDataset(e, { slug: "web", scrub: false });
  await deleteDataset(e, "web", "me@example.com");
  expect(await getDataset(e, "web")).toBeNull();
  expect(await listDatasets(e)).toEqual([]);
  await expect(updateDataset(e, "web", { version: 1, scrub: true })).rejects.toMatchObject({ statusCode: 404 });
  await expect(deleteDataset(e, "web")).rejects.toMatchObject({ statusCode: 404 });
  const row = await e.DB.prepare("SELECT deleted_at, deleted_by FROM datasets WHERE slug = 'web'").first<{ deleted_at: number; deleted_by: string }>();
  expect(row?.deleted_at).toBeNumber();
  expect(row?.deleted_by).toBe("me@example.com");

  // Ingest finds nothing in KV or the object and starts over with the defaults, as a new row.
  const loaded = await loadDatasetConfig(e, e.workspaceId, "web", undefined, 1_000);
  expect(loaded).toMatchObject({ source: "workspace", config: { slug: "web", scrub: true, version: 1 } });
  const recreated = await getDataset(e, "web");
  expect(recreated?.generated).toBe(true);
  expect("deletedAt" in (recreated ?? {})).toBe(false);
  await expect(createDataset(e, { slug: "web" })).rejects.toMatchObject({ statusCode: 409 });

  // And by hand after another delete.
  await deleteDataset(e, "web");
  expect((await createDataset(e, { slug: "web" })).generated).toBe(false);
  const count = await e.DB.prepare("SELECT count(*) AS n FROM datasets WHERE slug = 'web'").first<{ n: number }>();
  expect(count?.n).toBe(3);
});

test("deleted auto-created datasets do not count towards the limit", async () => {
  const e = env();
  for (let i = 0; i < MAX_AUTO_DATASETS; i++) await ensureDataset(e, `auto-${i}`);
  expect(await ensureDataset(e, "one-more")).toMatchObject({ dataset: null, reason: "limit" });
  await deleteDataset(e, "auto-0");
  expect(await ensureDataset(e, "one-more")).toMatchObject({ created: true });
});

test("enabled is stored as disabledAt, kept while it stays disabled, for datasets and their rules", async () => {
  const store = testStore();
  const created = await createDataset(store, { slug: "quiet", enabled: false, rules: [{ id: "r1", name: "", enabled: false, when: [], action: "drop" }] });
  expect(created.enabled).toBe(false);
  expect(created.disabledAt).toBeNumber();
  expect(created.rules[0]).toMatchObject({ enabled: false, disabledAt: expect.any(Number) });
  const firstDisabledAt = created.disabledAt;
  const firstRuleDisabledAt = created.rules[0]?.disabledAt;
  await Bun.sleep(2);
  const still = await updateDataset(store, "quiet", {
    version: 1,
    enabled: false,
    rules: [
      { id: "r1", name: "", enabled: false, when: [], action: "drop" },
      { id: "r2", name: "", enabled: true, when: [], action: "drop" },
    ],
  });
  expect(still.disabledAt).toBe(firstDisabledAt);
  expect(still.rules.map((r) => [r.enabled, r.disabledAt])).toEqual([
    [false, firstRuleDisabledAt],
    [true, null],
  ]);
  const enabled = await updateDataset(store, "quiet", { version: 2, enabled: true, rules: [{ ...(still.rules[0] as (typeof still.rules)[number]), enabled: true }] });
  expect(enabled).toMatchObject({ enabled: true, disabledAt: null });
  expect(enabled.rules[0]).toMatchObject({ enabled: true, disabledAt: null });
  expect(toDatasetConfig(enabled).enabled).toBe(true);
  const untouched = await updateDataset(store, "quiet", { version: 3, description: "x" });
  expect(untouched).toMatchObject({ enabled: true, disabledAt: null });
});

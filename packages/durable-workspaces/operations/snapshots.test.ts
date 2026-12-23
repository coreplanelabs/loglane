import { expect, test } from "bun:test";
import { testStore } from "../test/store";
import { LAST_VIEWED_EVERY_MS } from "./shares";
import { listSnapshots, newSnapshotId, recordSnapshot, resolveSnapshot, revokeSnapshot, snapshotObjectKey, touchSnapshot, updateSnapshot } from "./snapshots";

const testEnv = () => testStore();
const tokenOf = (path: string) => path.replace("/snapshot/", "");
const base = { title: "Checkout latency", visibility: "public" as const, sizeBytes: 1200, range: { from: 1000, to: 2000 }, hasOutliers: true };

test("a snapshot opens by its token, lists for the owner, and the link can be read back", async () => {
  const env = testEnv();
  const id = newSnapshotId();
  expect(id).toMatch(/^snap_/);
  const snapshot = await recordSnapshot(env, { ...base, id, createdBy: "a@example.com" });
  expect(snapshot.path).toMatch(/^\/snapshot\/llq_[A-Za-z0-9_-]{32}$/);
  expect(snapshot.path.endsWith(snapshot.tokenHint)).toBe(true);
  expect(snapshot).toMatchObject({ title: "Checkout latency", visibility: "public", range: { from: 1000, to: 2000 }, hasOutliers: true, expiresAt: null });

  const row = await resolveSnapshot(env, tokenOf(snapshot.path));
  expect(row?.id).toBe(id);
  expect(row?.objectKey).toBe(snapshotObjectKey(env.workspaceId, id));
  expect((await listSnapshots(env)).map((entry) => entry.path)).toEqual([snapshot.path]);
  expect(await resolveSnapshot(env, "llq_not-a-real-token")).toBeNull();
});

test("visibility, title and expiry change; an expired or revoked link no longer opens", async () => {
  const env = testEnv();
  const snapshot = await recordSnapshot(env, { ...base, id: newSnapshotId() });
  const changed = await updateSnapshot(env, snapshot.id, { visibility: "members", title: "Renamed" });
  expect(changed).toMatchObject({ visibility: "members", title: "Renamed", path: snapshot.path });

  await updateSnapshot(env, snapshot.id, { expiresAt: Date.now() + 1000 });
  expect(await resolveSnapshot(env, tokenOf(snapshot.path), Date.now() + 2000)).toBeNull();
  await expect(updateSnapshot(env, snapshot.id, { expiresAt: 1 })).rejects.toThrow("future");

  const { objectKey } = await revokeSnapshot(env, snapshot.id);
  expect(objectKey).toBe(snapshotObjectKey(env.workspaceId, snapshot.id));
  expect(await resolveSnapshot(env, tokenOf(snapshot.path))).toBeNull();
  expect(await listSnapshots(env)).toEqual([]);
  await expect(revokeSnapshot(env, snapshot.id)).rejects.toThrow("No snapshot");
});

test("an expiry in the past is refused, and views are recorded at most every few minutes", async () => {
  const env = testEnv();
  await expect(recordSnapshot(env, { ...base, id: newSnapshotId(), expiresAt: 1 })).rejects.toThrow("future");
  const snapshot = await recordSnapshot(env, { ...base, id: newSnapshotId() });
  const row = await resolveSnapshot(env, tokenOf(snapshot.path));
  if (!row) throw new Error("expected a row");
  expect(await touchSnapshot(env, row, 10_000_000)).toBe(true);
  expect(await touchSnapshot(env, { id: row.id, lastViewedAt: null }, 10_000_000 + 1000)).toBe(false);
  expect(await touchSnapshot(env, { id: row.id, lastViewedAt: 10_000_000 }, 10_000_000 + LAST_VIEWED_EVERY_MS + 1)).toBe(true);
});

test("the creator is the first last editor, and an edit records its editor", async () => {
  const env = testEnv();
  const snapshot = await recordSnapshot(env, { ...base, id: newSnapshotId(), createdBy: "usr_a" });
  expect(snapshot).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_a" });
  // An edit that changes nothing is not an edit.
  expect(await updateSnapshot(env, snapshot.id, { editedBy: "usr_b" })).toMatchObject({ lastEditedBy: "usr_a" });
  expect(await updateSnapshot(env, snapshot.id, { title: "Renamed", editedBy: "usr_b" })).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_b" });
});

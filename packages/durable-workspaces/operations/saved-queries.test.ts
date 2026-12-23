import { expect, test } from "bun:test";
import type { Calculation } from "@loglane/telemetry/explorer";
import { testStore } from "../test/store";
import { createDashboard, getDashboard } from "./dashboards";
import { createSavedQuery, deleteSavedQuery, getSavedQuery, listSavedQueries, updateSavedQuery } from "./saved-queries";

const errorsQuery = { view: "calculations", calculations: [{ operator: "count" }], filters: [{ key: "$metadata.level", type: "string", operation: "eq", value: "error" }] };

test("a saved query is stored normalised, with a fresh id and version 1", async () => {
  const env = testStore();
  const saved = await createSavedQuery(env, { name: "Errors", query: { ...errorsQuery, junk: true, limit: 100_000 } });
  expect(saved.id).toMatch(/^qry_/);
  expect(saved.version).toBe(1);
  expect(saved.query.view).toBe("calculations");
  expect(saved.query.filters).toHaveLength(1);
  expect("junk" in saved.query).toBe(false);
  expect(saved.query.limit).toBe(100);
  expect((await getSavedQuery(env, saved.id))?.query).toEqual(saved.query);
  expect((await listSavedQueries(env)).map((q) => q.id)).toEqual([saved.id]);
});

test("calculation names are kept, on a count as on a calculation of a key", async () => {
  const env = testStore();
  const calculations: Calculation[] = [
    { operator: "count", alias: "events" },
    { operator: "p90", key: "$metadata.duration", keyType: "number", alias: "slow" },
  ];
  const saved = await createSavedQuery(env, { name: "Named", query: { view: "calculations", calculations } });
  expect((await getSavedQuery(env, saved.id))?.query.calculations).toEqual(calculations);
  const renamed = await updateSavedQuery(env, saved.id, { version: 1, query: { view: "calculations", calculations: [{ operator: "count", alias: "all" }] } });
  expect(renamed.query.calculations).toEqual([{ operator: "count", alias: "all" }]);
});

test("an update with the version it read wins once; a stale one is refused with a 409", async () => {
  const env = testStore();
  const saved = await createSavedQuery(env, { name: "Errors", query: errorsQuery });
  const renamed = await updateSavedQuery(env, saved.id, { version: 1, name: "All errors" });
  expect(renamed.name).toBe("All errors");
  expect(renamed.version).toBe(2);
  await expect(updateSavedQuery(env, saved.id, { version: 1, name: "Late" })).rejects.toMatchObject({ statusCode: 409 });
  await expect(updateSavedQuery(env, "qry_missing", { version: 1, name: "x" })).rejects.toMatchObject({ statusCode: 404 });
  expect((await getSavedQuery(env, saved.id))?.name).toBe("All errors");
});

test("names are unique ignoring case, on create and on rename", async () => {
  const env = testStore();
  const errors = await createSavedQuery(env, { name: "Errors", query: errorsQuery });
  const latency = await createSavedQuery(env, { name: "Latency", query: { view: "calculations" } });
  await expect(createSavedQuery(env, { name: "errors", query: errorsQuery })).rejects.toMatchObject({ statusCode: 409, metadata: { code: "name_taken" } });
  await expect(updateSavedQuery(env, latency.id, { version: 1, name: "ERRORS" })).rejects.toMatchObject({ statusCode: 409, metadata: { code: "name_taken" } });
  // Renaming a query to its own name in another case is not a clash.
  expect((await updateSavedQuery(env, errors.id, { version: 1, name: "errors" })).name).toBe("errors");
  await expect(updateSavedQuery(env, errors.id, { version: 1, name: "x" })).rejects.toMatchObject({ statusCode: 409, metadata: { code: "version_conflict" } });
});

test("a row whose query cannot be read is skipped, and deleting a query touches no dashboard", async () => {
  const env = testStore();
  const errors = await createSavedQuery(env, { name: "Errors", query: errorsQuery });
  const broken = await createSavedQuery(env, { name: "Broken", query: errorsQuery });
  await env.DB.prepare("UPDATE saved_queries SET query = ? WHERE id = ?").bind("{not json", broken.id).run();
  expect((await listSavedQueries(env)).map((q) => q.id)).toEqual([errors.id]);
  expect(await getSavedQuery(env, broken.id)).toBeNull();

  const dashboard = await createDashboard(env, { name: "Checkout", widgets: [{ title: "Errors", query: errors.query, type: "timeseries", width: 6 }] });
  await deleteSavedQuery(env, errors.id);
  expect(await getSavedQuery(env, errors.id)).toBeNull();
  const after = await getDashboard(env, dashboard.id);
  expect(after?.version).toBe(1);
  expect(after?.widgets[0]?.query).toEqual(errors.query);
  await expect(deleteSavedQuery(env, errors.id)).rejects.toMatchObject({ statusCode: 404 });
});

test("deleting is soft: the row stays, reads leave it out, and its name can be used again", async () => {
  const env = testStore();
  const errors = await createSavedQuery(env, { name: "Errors", query: errorsQuery });
  await deleteSavedQuery(env, errors.id, "me@example.com");
  expect(await getSavedQuery(env, errors.id)).toBeNull();
  expect(await listSavedQueries(env)).toEqual([]);
  await expect(updateSavedQuery(env, errors.id, { version: 1, name: "Back" })).rejects.toMatchObject({ statusCode: 404 });
  const row = await env.DB.prepare("SELECT deleted_at, deleted_by FROM saved_queries WHERE id = ?").bind(errors.id).first<{ deleted_at: number; deleted_by: string }>();
  expect(row?.deleted_at).toBeNumber();
  expect(row?.deleted_by).toBe("me@example.com");

  const again = await createSavedQuery(env, { name: "errors", query: errorsQuery });
  expect((await listSavedQueries(env)).map((q) => q.id)).toEqual([again.id]);
  expect("deletedAt" in again).toBe(false);
  // A live one still holds its name.
  await expect(createSavedQuery(env, { name: "ERRORS", query: errorsQuery })).rejects.toMatchObject({ statusCode: 409 });
});

test("the creator is the first last editor; an update records its editor, and a delete its deleter", async () => {
  const env = testStore();
  const saved = await createSavedQuery(env, { name: "Errors", query: errorsQuery, createdBy: "usr_a" });
  expect(saved).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_a" });
  // Without an editor the column is left alone.
  expect(await updateSavedQuery(env, saved.id, { version: 1, name: "Errors 2" })).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_a" });
  expect(await updateSavedQuery(env, saved.id, { version: 2, name: "Errors 3", editedBy: "usr_b" })).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_b" });
  await deleteSavedQuery(env, saved.id, "usr_c");
  const row = await env.DB.prepare("SELECT deleted_by, last_edited_by FROM saved_queries WHERE id = ?").bind(saved.id).first();
  expect(row).toEqual({ deleted_by: "usr_c", last_edited_by: "usr_c" });
});

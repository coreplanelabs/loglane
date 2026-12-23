import { expect, test } from "bun:test";
import { testStore } from "../test/store";
import { createDashboard, deleteDashboard, getDashboard, listDashboards, updateDashboard } from "./dashboards";

const requests = { view: "calculations", calculations: [{ operator: "count" }] };

test("a dashboard keeps its widgets in order, each with its own id and its own normalised query", async () => {
  const env = testStore();
  const dashboard = await createDashboard(env, {
    name: "API",
    defaultRange: { kind: "relative", ms: 86_400_000 },
    widgets: [
      { title: "Requests over time", query: { ...requests, junk: 1 }, type: "timeseries", width: 12 },
      { title: "Requests", query: requests, type: "statistic", width: 4 },
    ],
  });
  expect(dashboard.id).toMatch(/^dsh_/);
  expect(dashboard.widgets.map((w) => w.type)).toEqual(["timeseries", "statistic"]);
  expect(new Set(dashboard.widgets.map((w) => w.id)).size).toBe(2);
  expect(dashboard.widgets[0]?.title).toBe("Requests over time");
  expect(dashboard.widgets[0]?.query.view).toBe("calculations");
  expect("junk" in (dashboard.widgets[0]?.query ?? {})).toBe(false);
  expect((await getDashboard(env, dashboard.id))?.defaultRange).toEqual({ kind: "relative", ms: 86_400_000 });
  expect((await listDashboards(env)).map((d) => d.id)).toEqual([dashboard.id]);
});

test("widgets need complete calculations, a known type and a width", async () => {
  const env = testStore();
  const widget = { title: "x", query: requests, type: "table" as const, width: 6 as const };
  await expect(createDashboard(env, { name: "x", widgets: [{ ...widget, query: { view: "calculations", calculations: [{ operator: "p95" }] } }] })).rejects.toMatchObject({
    statusCode: 400,
  });
  await expect(createDashboard(env, { name: "x", widgets: [{ ...widget, type: "pie" as never }] })).rejects.toMatchObject({ statusCode: 400 });
  await expect(createDashboard(env, { name: "x", widgets: [{ ...widget, width: 5 as never }] })).rejects.toMatchObject({ statusCode: 400 });
  expect(await listDashboards(env)).toEqual([]);
});

test("a non-calculation query is stored as a list, and a list type on a calculation becomes a line chart", async () => {
  const env = testStore();
  const dashboard = await createDashboard(env, {
    name: "Lists",
    widgets: [
      { title: "Traces", query: { view: "traces" }, type: "table", width: 12 },
      { title: "Requests", query: requests, type: "list", width: 6 },
    ],
  });
  expect(dashboard.widgets.map((widget) => widget.type)).toEqual(["list", "timeseries"]);
});

test("a widget that can no longer be read is left out instead of failing the dashboard", async () => {
  const env = testStore();
  const dashboard = await createDashboard(env, { name: "API", widgets: [{ title: "Requests", query: requests, type: "table", width: 6 }] });
  const stored = JSON.stringify([...dashboard.widgets, { id: "wdg_bad", type: "pie", width: 6, query: requests }, "junk"]);
  await env.DB.prepare("UPDATE dashboards SET widgets = ? WHERE id = ?").bind(stored, dashboard.id).run();
  expect((await getDashboard(env, dashboard.id))?.widgets.map((w) => w.id)).toEqual([dashboard.widgets[0]?.id]);
  await env.DB.prepare("UPDATE dashboards SET widgets = ? WHERE id = ?").bind("{oops", dashboard.id).run();
  expect((await getDashboard(env, dashboard.id))?.widgets).toEqual([]);
});

test("updates keep existing widget ids, check the version, and deletes are final", async () => {
  const env = testStore();
  const dashboard = await createDashboard(env, { name: "API", widgets: [{ title: "Requests", query: requests, type: "table", width: 6 }] });
  const widgetId = dashboard.widgets[0]?.id;
  const updated = await updateDashboard(env, dashboard.id, {
    version: 1,
    name: "API overview",
    widgets: [
      { id: widgetId, title: "Requests", query: requests, type: "table", width: 12 },
      { title: "By status", query: { ...requests, groupBys: [{ type: "string", value: "$metadata.status" }] }, type: "bar", width: 6 },
    ],
  });
  expect(updated.version).toBe(2);
  expect(updated.widgets[0]?.id).toBe(widgetId);
  expect(updated.widgets[0]?.width).toBe(12);
  expect(updated.widgets[1]?.query.groupBys).toHaveLength(1);
  await expect(updateDashboard(env, dashboard.id, { version: 1, name: "stale" })).rejects.toMatchObject({ statusCode: 409 });

  await deleteDashboard(env, dashboard.id);
  expect(await getDashboard(env, dashboard.id)).toBeNull();
  await expect(deleteDashboard(env, dashboard.id)).rejects.toMatchObject({ statusCode: 404 });
});

test("deleting a dashboard is soft: the row stays and reads leave it out", async () => {
  const env = testStore();
  const dashboard = await createDashboard(env, { name: "API" });
  const other = await createDashboard(env, { name: "API" });
  await deleteDashboard(env, dashboard.id, "me@example.com");
  expect(await getDashboard(env, dashboard.id)).toBeNull();
  expect((await listDashboards(env)).map((d) => d.id)).toEqual([other.id]);
  await expect(updateDashboard(env, dashboard.id, { version: 1, name: "Back" })).rejects.toMatchObject({ statusCode: 404 });
  const row = await env.DB.prepare("SELECT deleted_at, deleted_by FROM dashboards WHERE id = ?").bind(dashboard.id).first<{ deleted_at: number; deleted_by: string }>();
  expect(row?.deleted_at).toBeNumber();
  expect(row?.deleted_by).toBe("me@example.com");
  expect("deletedAt" in other).toBe(false);
});

test("the creator is the first last editor; an update records its editor, and a delete its deleter", async () => {
  const env = testStore();
  const dashboard = await createDashboard(env, { name: "API", createdBy: "usr_a" });
  expect(dashboard).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_a" });
  expect(await updateDashboard(env, dashboard.id, { version: 1, name: "API 2" })).toMatchObject({ lastEditedBy: "usr_a" });
  expect(await updateDashboard(env, dashboard.id, { version: 2, name: "API 3", editedBy: "usr_b" })).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_b" });
  await deleteDashboard(env, dashboard.id, "usr_c");
  const row = await env.DB.prepare("SELECT deleted_by, last_edited_by FROM dashboards WHERE id = ?").bind(dashboard.id).first();
  expect(row).toEqual({ deleted_by: "usr_c", last_edited_by: "usr_c" });
});

test("a heatmap and bars over time are widget types too", async () => {
  const env = testStore();
  const heatmap = { view: "calculations", calculations: [{ operator: "heatmap", key: "$metadata.duration", keyType: "number" }] };
  const dashboard = await createDashboard(env, {
    name: "Latency",
    widgets: [
      { title: "Latency", query: heatmap, type: "heatmap", width: 12 },
      { title: "Errors over time", query: requests, type: "stacked", width: 6 },
    ],
  });
  expect(dashboard.widgets.map((w) => w.type)).toEqual(["heatmap", "stacked"]);
});

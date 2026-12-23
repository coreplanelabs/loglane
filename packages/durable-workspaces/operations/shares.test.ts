import { expect, test } from "bun:test";
import { testStore } from "../test/store";
import { createDashboard, deleteDashboard, updateDashboard } from "./dashboards";
import { createShare, LAST_VIEWED_EVERY_MS, listShares, resolveShare, revokeShare, rotateShare, setShareExpiry, touchShare } from "./shares";

const testEnv = () => testStore();
const query = { view: "calculations", calculations: [{ operator: "count" }] };
const tokenOf = (path: string) => path.replace("/share/", "");

async function withDashboard() {
  const env = testEnv();
  const dashboard = await createDashboard(env, {
    name: "API",
    widgets: [
      { title: "Requests", query, type: "timeseries", width: 6 },
      { title: "Total", query, type: "statistic", width: 4 },
    ],
  });
  return { env, dashboard, widgetId: dashboard.widgets[0]?.id as string };
}

test("a link is created once, opens its dashboard, and the owner can read the link back", async () => {
  const { env, dashboard } = await withDashboard();
  const first = await createShare(env, { dashboardId: dashboard.id, createdBy: "a@example.com" });
  expect(first.created).toBe(true);
  expect(first.share.id).toMatch(/^shr_/);
  expect(first.share.path).toMatch(/^\/share\/lls_[A-Za-z0-9_-]{32}$/);
  expect(first.share.path.endsWith(first.share.tokenHint)).toBe(true);

  const again = await createShare(env, { dashboardId: dashboard.id });
  expect(again.created).toBe(false);
  expect(again.share.path).toBe(first.share.path);
  expect((await listShares(env, dashboard.id)).map((share) => share.path)).toEqual([first.share.path]);

  const resolved = await resolveShare(env, tokenOf(first.share.path));
  expect(resolved?.dashboard.id).toBe(dashboard.id);
  expect(resolved?.widgets).toHaveLength(2);

  // The token itself is not stored in the clear.
  const raw = JSON.stringify(await env.DB.prepare("SELECT * FROM dashboard_shares").bind().all());
  expect(raw).not.toContain(tokenOf(first.share.path));
});

test("a widget link shows only its widget, and lives beside the dashboard link", async () => {
  const { env, dashboard, widgetId } = await withDashboard();
  const whole = await createShare(env, { dashboardId: dashboard.id });
  const embed = await createShare(env, { dashboardId: dashboard.id, widgetId });
  expect(embed.share.path).not.toBe(whole.share.path);
  expect((await resolveShare(env, tokenOf(embed.share.path)))?.widgets.map((widget) => widget.id)).toEqual([widgetId]);
  expect(await listShares(env, dashboard.id)).toHaveLength(2);
  await expect(createShare(env, { dashboardId: dashboard.id, widgetId: "wdg_nope" })).rejects.toMatchObject({ statusCode: 404 });
  await expect(createShare(env, { dashboardId: "dsh_nope" })).rejects.toMatchObject({ statusCode: 404 });
});

test("rotating replaces the token, revoking ends it", async () => {
  const { env, dashboard } = await withDashboard();
  const { share } = await createShare(env, { dashboardId: dashboard.id, expiresAt: Date.now() + 86_400_000 });
  const rotated = await rotateShare(env, dashboard.id, share.id);
  expect(rotated.id).not.toBe(share.id);
  expect(rotated.expiresAt).toBe(share.expiresAt);
  expect(await resolveShare(env, tokenOf(share.path))).toBeNull();
  expect(await resolveShare(env, tokenOf(rotated.path))).not.toBeNull();
  await expect(rotateShare(env, dashboard.id, share.id)).rejects.toMatchObject({ statusCode: 404 });

  await revokeShare(env, dashboard.id, rotated.id);
  expect(await resolveShare(env, tokenOf(rotated.path))).toBeNull();
  expect(await listShares(env, dashboard.id)).toEqual([]);
  await expect(revokeShare(env, dashboard.id, rotated.id)).rejects.toMatchObject({ statusCode: 404 });
  // A fresh link can be made after a revoke.
  expect((await createShare(env, { dashboardId: dashboard.id })).created).toBe(true);
});

test("an expired link is dead, and creating again replaces it", async () => {
  const { env, dashboard } = await withDashboard();
  await expect(createShare(env, { dashboardId: dashboard.id, expiresAt: Date.now() - 1 })).rejects.toMatchObject({ statusCode: 400 });
  const { share } = await createShare(env, { dashboardId: dashboard.id, expiresAt: Date.now() + 60_000 });
  const later = Date.now() + 120_000;
  expect(await resolveShare(env, tokenOf(share.path), later)).toBeNull();

  await env.DB.prepare("UPDATE dashboard_shares SET expires_at = ? WHERE id = ?")
    .bind(Date.now() - 1, share.id)
    .run();
  expect(await listShares(env, dashboard.id)).toEqual([]);
  const fresh = await createShare(env, { dashboardId: dashboard.id });
  expect(fresh.created).toBe(true);
  expect(fresh.share.expiresAt).toBeNull();

  const changed = await setShareExpiry(env, dashboard.id, fresh.share.id, Date.now() + 3_600_000);
  expect(changed.expiresAt).toBeGreaterThan(Date.now());
  expect((await setShareExpiry(env, dashboard.id, fresh.share.id, null)).expiresAt).toBeNull();
});

test("deleting the dashboard or the widget kills the link", async () => {
  const { env, dashboard, widgetId } = await withDashboard();
  const embed = await createShare(env, { dashboardId: dashboard.id, widgetId });
  const whole = await createShare(env, { dashboardId: dashboard.id });
  await updateDashboard(env, dashboard.id, { version: 1, widgets: dashboard.widgets.filter((widget) => widget.id !== widgetId) });
  expect(await resolveShare(env, tokenOf(embed.share.path))).toBeNull();
  expect(await resolveShare(env, tokenOf(whole.share.path))).not.toBeNull();
  await deleteDashboard(env, dashboard.id);
  expect(await resolveShare(env, tokenOf(whole.share.path))).toBeNull();
});

test("malformed or unknown tokens resolve to nothing", async () => {
  const env = testEnv();
  expect(await resolveShare(env, "nope")).toBeNull();
  expect(await resolveShare(env, `lls_${"a".repeat(32)}`)).toBeNull();
});

test("views are recorded at most once every five minutes", async () => {
  const { env, dashboard } = await withDashboard();
  const { share } = await createShare(env, { dashboardId: dashboard.id });
  const now = Date.now();
  expect(await touchShare(env, { id: share.id, lastViewedAt: null }, now)).toBe(true);
  // A stale read (another isolate already wrote) is caught by the condition.
  expect(await touchShare(env, { id: share.id, lastViewedAt: null }, now + 1000)).toBe(false);
  expect(await touchShare(env, { id: share.id, lastViewedAt: now }, now + 1000)).toBe(false);
  expect(await touchShare(env, { id: share.id, lastViewedAt: now }, now + LAST_VIEWED_EVERY_MS + 1)).toBe(true);
  expect((await listShares(env, dashboard.id))[0]?.lastViewedAt).toBe(now + LAST_VIEWED_EVERY_MS + 1);
});

test("deleting a dashboard revokes its links", async () => {
  const { env, dashboard, widgetId } = await withDashboard();
  await createShare(env, { dashboardId: dashboard.id, widgetId });
  await createShare(env, { dashboardId: dashboard.id });
  await deleteDashboard(env, dashboard.id);
  const { results } = await env.DB.prepare("SELECT revoked_at FROM dashboard_shares WHERE dashboard_id = ?").bind(dashboard.id).all<{ revoked_at: number | null }>();
  expect(results).toHaveLength(2);
  expect(results.every((row) => typeof row.revoked_at === "number")).toBe(true);
});

test("a rotated link belongs to the rotator; a new expiry records who set it", async () => {
  const { env, dashboard } = await withDashboard();
  const { share } = await createShare(env, { dashboardId: dashboard.id, createdBy: "usr_a" });
  expect(share).toMatchObject({ createdBy: "usr_a", lastEditedBy: "usr_a" });
  const rotated = await rotateShare(env, dashboard.id, share.id, "usr_b");
  expect(rotated).toMatchObject({ createdBy: "usr_b", lastEditedBy: "usr_b" });
  expect(await setShareExpiry(env, dashboard.id, rotated.id, null)).toMatchObject({ lastEditedBy: "usr_b" });
  expect(await setShareExpiry(env, dashboard.id, rotated.id, Date.now() + 60_000, "usr_c")).toMatchObject({ createdBy: "usr_b", lastEditedBy: "usr_c" });
});

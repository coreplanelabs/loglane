import { afterEach, expect, test } from "bun:test";
import { app } from "../app";
import type { Bindings } from "../bindings";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";

const QUERY_STORE = {
  CLOUDFLARE_ACCOUNT_ID: "acct",
  BASIN_SQL_TOKEN: "basin",
  ANALYTICS_ENGINE_API_TOKEN: "wae",
  LAKE_BUCKET: "lake",
  TELEMETRY_EVENTS_DATASET: "loglane_telemetry_events",
} as Partial<Bindings>;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// Answers every lake and Analytics Engine query with no rows, and keeps the SQL it was sent.
function captureQueries(): string[] {
  const sql: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = String(init?.body ?? "");
    if (url.includes("/basin-sql/")) {
      sql.push((JSON.parse(body) as { query: string }).query);
      return Response.json({ success: true, result: { schema: [], rows: [] } });
    }
    if (url.includes("/analytics_engine/sql")) {
      sql.push(body);
      return Response.json({ data: [] });
    }
    return realFetch(input, init);
  }) as typeof fetch;
  return sql;
}

test("the services views need a session or an API key", async () => {
  const env = testEnv();
  const { workspace } = await testMember(env, app);
  const call = (path: string, init: RequestInit = {}) => app.request(`https://logs.example.com${path}`, init, env, testCtx);
  for (const path of [
    `/api/v1/services/${workspace.id}`,
    `/api/v1/services/${workspace.id}/breakdown?service=api&by=endpoints`,
    `/api/v1/service-map/${workspace.id}`,
    `/api/v1/metrics/${workspace.id}`,
  ]) {
    expect((await call(path)).status).toBe(401);
  }
  expect((await call(`/api/v1/metrics/${workspace.id}/series`, { method: "POST", body: "{}" })).status).toBe(401);
});

test("another workspace's services answer 403", async () => {
  const env = testEnv(QUERY_STORE);
  const ada = await testMember(env, app);
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  captureQueries();
  for (const path of [`/api/v1/services/${bob.workspace.id}`, `/api/v1/service-map/${bob.workspace.id}`, `/api/v1/metrics/${bob.workspace.id}`]) {
    expect((await ada.send(path)).status).toBe(403);
  }
  expect((await ada.send(`/api/v1/metrics/${bob.workspace.id}/series`, "POST", { metric: "m", mode: "rate", timeframe: { from: 0, to: 60_000 } })).status).toBe(403);
});

test("bad input is a 400 and missing query credentials a 503", async () => {
  const env = testEnv({ CLOUDFLARE_ACCOUNT_ID: "", BASIN_SQL_TOKEN: "" } as Partial<Bindings>);
  const { workspace, send } = await testMember(env, app);
  expect((await send(`/api/v1/services/${workspace.id}/breakdown?service=api&by=nope`)).status).toBe(400);
  expect((await send(`/api/v1/service-map/${workspace.id}?from=5`)).status).toBe(400);
  expect((await send(`/api/v1/service-map/${workspace.id}?last=3600000`)).status).toBe(503);
  const series = await send(`/api/v1/metrics/${workspace.id}/series`, "POST", { metric: "http.requests", mode: "rate", timeframe: { from: 0, to: 60_000 } });
  expect(series.status).toBe(503);
});

test("every services, map and metrics query reads only the workspace in the path, first thing in its WHERE", async () => {
  const env = testEnv(QUERY_STORE);
  const { workspace, send } = await testMember(env, app);
  const sql = captureQueries();
  const now = Date.now();
  // An old window reads the lake; a recent one may read Analytics Engine. Both are covered.
  const windows = [`last=3600000`, `from=${now - 200 * 86_400_000}&to=${now - 199 * 86_400_000}`];
  for (const window of windows) {
    expect((await send(`/api/v1/services/${workspace.id}?${window}`)).status).toBe(200);
    expect((await send(`/api/v1/services/${workspace.id}/breakdown?service=api&by=endpoints&${window}`)).status).toBe(200);
    expect((await send(`/api/v1/service-map/${workspace.id}?${window}`)).status).toBe(200);
    expect((await send(`/api/v1/metrics/${workspace.id}?${window}`)).status).toBe(200);
  }
  expect((await send(`/api/v1/metrics/${workspace.id}/series`, "POST", { metric: "http.requests", mode: "rate", timeframe: { from: now - 3_600_000, to: now } })).status).toBe(200);
  expect(sql.length).toBeGreaterThan(8);
  expect(sql.some((query) => query.includes("index1 = "))).toBe(true);
  expect(sql.some((query) => query.includes(`"workspaceId" = `))).toBe(true);
  for (const query of sql) {
    const where = query.split("WHERE")[1]?.trim() ?? "";
    expect(where.startsWith(`"workspaceId" = '${workspace.id}'`) || where.startsWith(`index1 = '${workspace.id}'`)).toBe(true);
  }
});

test("the OpenAPI document describes the services routes under the workspace", async () => {
  const doc = (await (await app.request("https://logs.example.com/api/openapi.json", {}, testEnv(), testCtx)).json()) as { paths: Record<string, unknown> };
  expect(Object.keys(doc.paths)).toEqual(
    expect.arrayContaining([
      "/api/v1/services/{workspaceId}",
      "/api/v1/services/{workspaceId}/breakdown",
      "/api/v1/service-map/{workspaceId}",
      "/api/v1/metrics/{workspaceId}",
      "/api/v1/metrics/{workspaceId}/series",
    ]),
  );
});

test("each services, map and metrics read is an internal event", async () => {
  const env = testEnv(QUERY_STORE);
  const { workspace, send } = await testMember(env, app);
  captureQueries();
  await send(`/api/v1/services/${workspace.id}?last=3600000&datasets=shop`);
  await send(`/api/v1/services/${workspace.id}/breakdown?service=api&by=endpoints&last=3600000`);
  await send(`/api/v1/service-map/${workspace.id}?last=3600000`);
  await send(`/api/v1/metrics/${workspace.id}?last=3600000`);
  await send(`/api/v1/metrics/${workspace.id}/series`, "POST", { metric: "http.requests", mode: "rate", timeframe: { from: Date.now() - 60_000, to: Date.now() } });
  const events = await sentEvents(env, "telemetry.query_executed");
  expect(events.map((event) => [event.data.kind, event.data.ok])).toEqual([
    ["services", true],
    ["service_breakdown", true],
    ["service_map", true],
    ["metrics", true],
    ["metric_series", true],
  ]);
  expect(events[0]?.data).toMatchObject({ datasets: ["shop"], timeframeMs: 3_600_000 });
  expect(events[1]?.data.view).toBe("endpoints");
  for (const event of events) expect(event.workspaceId).toBe(workspace.id);
});

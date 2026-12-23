import { afterEach, expect, test } from "bun:test";
import { PermissionScopes } from "@loglane/store/permissions";
import { app } from "../app";
import type { Bindings } from "../bindings";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";
import { type CaptureInput, type EventsCaptureInput, snapshotCapture, traceBatches, withPatternFilter } from "./snapshots";

const memoryR2 = () => {
  const map = new Map<string, string>();
  return {
    map,
    bucket: {
      put: async (key: string, value: string) => void map.set(key, value),
      get: async (key: string) => (map.has(key) ? { json: async () => JSON.parse(map.get(key) as string) } : null),
      delete: async (key: string) => void map.delete(key),
    } as unknown as R2Bucket,
  };
};
const query = { view: "calculations", calculations: [{ operator: "count" }], filters: [{ key: "secret.field", type: "string", operation: "=", value: "hush" }] };
const range = { from: Date.now() - 3_600_000, to: Date.now() - 60_000 };

const original = snapshotCapture.run;
const originalEvents = snapshotCapture.events;
let captured: CaptureInput[] = [];
let capturedEvents: EventsCaptureInput[] = [];
afterEach(() => {
  snapshotCapture.run = original;
  snapshotCapture.events = originalEvents;
  captured = [];
  capturedEvents = [];
});
const span = (id: string) => ({ timestamp: range.from + 1000, dataset: "api", source: {}, $metadata: { id, type: "span", traceId: "t-1", requestId: "r-1", spanId: id } });

async function setup(extra: Partial<Bindings> = {}) {
  const r2 = memoryR2();
  snapshotCapture.run = async (_env, input) => {
    captured.push(input);
    return {
      calculations: [{ alias: "COUNT", series: [], aggregates: [] }],
      outliers: input.outliers
        ? { selection: input.outliers.selection, result: { selection: { count: 3, sampled: 3 }, baseline: { count: 9, sampled: 9 }, dimensions: [], statistics: {} } as never }
        : null,
    };
  };
  snapshotCapture.events = async (_env, input) => {
    capturedEvents.push(input);
    return { events: input.subject === "empty" ? [] : ([span("s1"), span("s2")] as never), truncated: false };
  };
  const env = testEnv({ SNAPSHOTS: r2.bucket, ...extra });
  const call = (path: string, init: RequestInit = {}) => app.request(`https://logs.example.com${path}`, init, env, testCtx);
  const ada = await testMember(env, app);
  const ws = ada.workspace.id;
  // Paths are relative to the workspace: send("", "POST") is /api/v1/snapshots/<ws>.
  const send = (path: string, method = "GET", body?: unknown) => ada.send(`/api/v1/snapshots/${ws}${path}`, method, body);
  return { env, r2, call, send, cookie: ada.cookie, ada, ws };
}

type SnapshotBody = { id: string; path: string; visibility: string; hasOutliers: boolean; sizeBytes: number; createdBy: string; lastEditedBy: string };

test("creating, renaming, opening and deleting a snapshot are internal events without the token", async () => {
  const { env, call, send, ws, ada } = await setup();
  const snapshot = (await (await send("", "POST", { title: "Slow checkout", visibility: "public", query, range })).json()) as SnapshotBody;
  await send(`/${snapshot.id}`, "PATCH", { title: "Slower checkout" });
  const token = snapshot.path.slice("/snapshot/".length);
  expect((await call(`/api/public/snapshots/${token}`)).status).toBe(200);
  await send(`/${snapshot.id}`, "DELETE");

  const events = await sentEvents(env, "query_snapshot.created", "query_snapshot.updated", "query_snapshot.viewed", "query_snapshot.deleted");
  expect(events.map((event) => event.type)).toEqual(["query_snapshot.created", "query_snapshot.updated", "query_snapshot.viewed", "query_snapshot.deleted"]);
  for (const event of events) expect(event).toMatchObject({ workspaceId: ws, resource: { type: "query_snapshot", id: snapshot.id } });
  expect(events[0]).toMatchObject({ origin: "web", actor: { type: "user", id: ada.user.id } });
  expect(events[1]?.data).toMatchObject({ snapshot: { title: "Slower checkout" } });
  expect(events[2]).toMatchObject({ origin: "public", actor: { type: "anonymous" }, data: { public: true, member: false, kind: "results" } });
  const serialized = JSON.stringify(events);
  expect(serialized).not.toContain(token);
  expect(serialized).not.toContain('"path"');
});

test("a member freezes results with their outliers; anyone with a public link reads them and the query", async () => {
  const { r2, call, send, cookie, ws, ada } = await setup();
  const selection = { from: range.from + 60_000, to: range.from + 120_000, key: "duration", min: 10, max: 20 };
  const created = await send("", "POST", {
    title: "Slow checkout",
    description: "Checkout slowed down after the deploy.",
    visibility: "public",
    query,
    range,
    outliers: { selection },
  });
  expect(created.status).toBe(201);
  const snapshot = (await created.json()) as SnapshotBody;
  expect(snapshot.path).toMatch(/^\/snapshot\/llq_/);
  expect(snapshot.hasOutliers).toBe(true);
  expect((snapshot as SnapshotBody & { description: string }).description).toBe("Checkout slowed down after the deploy.");
  expect(snapshot.sizeBytes).toBeGreaterThan(0);
  expect(captured[0]?.range).toEqual(range);
  expect(captured[0]?.outliers?.selection).toEqual(selection);
  expect([...r2.map.keys()]).toEqual([`snapshots/${ws}/${snapshot.id}.json`]);
  expect(snapshot).toMatchObject({ createdBy: ada.user.id, lastEditedBy: ada.user.id });
  expect(captured[0]?.workspaceId).toBe(ws);

  const token = snapshot.path.slice("/snapshot/".length);
  const anonymous = await call(`/api/public/snapshots/${token}`);
  expect(anonymous.status).toBe(200);
  expect(anonymous.headers.get("cache-control")).toBe("no-store");
  const shown = (await anonymous.json()) as { title: string; query: unknown; outliers: { selection: unknown }; calculations: unknown[]; range: unknown };
  expect(shown).toMatchObject({ title: "Slow checkout", description: "Checkout slowed down after the deploy.", member: false, range, outliers: { selection } });
  expect((shown.query as { range: unknown }).range).toEqual({ kind: "absolute", ...range });

  const member = (await (await call(`/api/public/snapshots/${token}`, { headers: { cookie } })).json()) as { query: { range: unknown } };
  expect(member.query.range).toEqual({ kind: "absolute", ...range });
});

test("a members-only snapshot asks for a session; deleting it turns the link off and removes the results", async () => {
  const { r2, call, send, cookie } = await setup();
  const snapshot = (await (await send("", "POST", { title: "Errors", visibility: "members", query, range })).json()) as SnapshotBody;
  const token = snapshot.path.slice("/snapshot/".length);
  const anonymous = await call(`/api/public/snapshots/${token}`);
  expect(anonymous.status).toBe(401);
  expect(((await anonymous.json()) as { code: string }).code).toBe("sign_in_required");
  expect((await call(`/api/public/snapshots/${token}`, { headers: { cookie } })).status).toBe(200);

  const made = (await (await send(`/${snapshot.id}`, "PATCH", { visibility: "public", description: "Errors since noon" })).json()) as SnapshotBody & {
    description: string | null;
  };
  expect(made.visibility).toBe("public");
  expect(made.description).toBe("Errors since noon");
  expect((await call(`/api/public/snapshots/${token}`)).status).toBe(200);

  const listed = (await (await send("")).json()) as { snapshots: SnapshotBody[] };
  expect(listed.snapshots.map((entry) => entry.id)).toEqual([snapshot.id]);

  expect((await send(`/${snapshot.id}`, "DELETE")).status).toBe(200);
  expect(r2.map.size).toBe(0);
  expect((await call(`/api/public/snapshots/${token}`)).status).toBe(404);
  expect((await send(`/${snapshot.id}`, "DELETE")).status).toBe(404);
});

test("bad requests are refused before anything is stored, and the routes need a session or key", async () => {
  const { r2, call, send, ws } = await setup();
  const post = (body: unknown) => send("", "POST", body);
  expect((await post({ title: "x", visibility: "everyone", query, range })).status).toBe(400);
  expect((await post({ title: "x", visibility: "public", query, range: { from: range.to, to: range.from } })).status).toBe(400);
  expect((await post({ title: "x", visibility: "public", query, range: { from: 1, to: 1 + 100 * 86_400_000 } })).status).toBe(400);
  expect((await post({ title: "x", visibility: "public", query, range, outliers: { selection: { from: range.from - 10, to: range.to } } })).status).toBe(400);
  expect(r2.map.size).toBe(0);
  expect(captured).toEqual([]);
  expect((await call(`/api/v1/snapshots/${ws}`)).status).toBe(401);
  expect((await call(`/api/public/snapshots/llq_${"x".repeat(32)}`)).status).toBe(404);
});

test("without the bucket, sharing results says it is not set up", async () => {
  const { send } = await setup({ SNAPSHOTS: undefined });
  const response = await send("", "POST", { title: "x", visibility: "public", query, range });
  expect(response.status).toBe(503);
});

test("a trace or a request freezes its events; members also get its id, to open it live", async () => {
  const { call, send, cookie, ws } = await setup();
  for (const [kind, field] of [
    ["trace", "traceId"],
    ["request", "requestId"],
  ] as const) {
    const created = await send("", "POST", { kind, title: `A ${kind}`, visibility: "public", [field]: "t-1", range });
    expect(created.status).toBe(201);
    const snapshot = (await created.json()) as SnapshotBody & { kind: string };
    expect(snapshot.kind).toBe(kind);
    expect(snapshot.hasOutliers).toBe(false);
    expect(capturedEvents.at(-1)).toEqual({ workspaceId: ws, kind, subject: "t-1", range });

    const token = snapshot.path.slice("/snapshot/".length);
    const anonymous = (await (await call(`/api/public/snapshots/${token}`)).json()) as { kind: string; events: unknown[]; subject: unknown; truncated: boolean };
    expect(anonymous).toMatchObject({ kind, subject: null, truncated: false });
    expect(anonymous.events).toHaveLength(2);
    const member = (await (await call(`/api/public/snapshots/${token}`, { headers: { cookie } })).json()) as { subject: unknown };
    expect(member.subject).toBe("t-1");
  }
  expect(captured).toHaveLength(0);

  const listed = (await (await send("")).json()) as { snapshots: Array<{ kind: string }> };
  expect(listed.snapshots.map((item) => item.kind).sort()).toEqual(["request", "trace"]);
});

test("a trace with no events in the window is not frozen", async () => {
  const { r2, send } = await setup();
  const created = await send("", "POST", { kind: "trace", title: "Nothing", visibility: "members", traceId: "empty", range });
  expect(created.status).toBe(400);
  expect(r2.map.size).toBe(0);
});

test("results freeze Explore's other tabs and the markers, and older snapshots without them still open", async () => {
  const { r2, call, send, ws } = await setup();
  const event = span("e1");
  const previous = snapshotCapture.run;
  snapshotCapture.run = async (env, input) => ({
    ...(await previous(env, input)),
    requests: { "r-1": [event] } as never,
    traces: [{ traceId: "t-1", spans: 3 }] as never,
    events: { events: [event] as never, series: [], count: 1, hasMore: false },
    markers: [{ id: "mrk_1", name: "Deploy api", startTime: range.from + 10 }] as never,
    capped: { requests: true, traces: false, requestEvents: true },
    patterns: [{ pattern: "user <*> failed", field: "messageTemplate", templates: [], filter: {} as never, service: "auth", count: 1, series: [] }],
    patternDetails: [{ events: { events: [event] as never, series: [], count: 1, hasMore: false }, tokens: { sampled: 1, matched: 1, tokens: [] } }],
  });
  const snapshot = (await (await send("", "POST", { title: "All tabs", visibility: "public", query: { ...query, calculations: [] }, range })).json()) as SnapshotBody;
  const token = snapshot.path.slice("/snapshot/".length);
  const shown = (await (await call(`/api/public/snapshots/${token}`)).json()) as {
    requests: object;
    traces: unknown[];
    events: { count: number };
    markers: Array<{ name: string }>;
  };
  expect(Object.keys(shown.requests)).toEqual(["r-1"]);
  expect(shown.traces).toHaveLength(1);
  expect(shown.events.count).toBe(1);
  expect(shown.markers.map((marker) => marker.name)).toEqual(["Deploy api"]);
  expect((shown as unknown as { capped: unknown }).capped).toEqual({ requests: true, traces: false, requestEvents: true });
  expect((shown as unknown as { patternDetails: Array<{ events: { count: number } }> }).patternDetails[0]?.events.count).toBe(1);

  // A document from before the other tabs were frozen: the tabs come back null, the markers empty.
  const key = `snapshots/${ws}/${snapshot.id}.json`;
  const stored = JSON.parse(r2.map.get(key) as string);
  for (const field of ["requests", "traces", "events", "markers", "capped", "patternDetails"]) delete stored[field];
  r2.map.set(key, JSON.stringify(stored));
  const old = (await (await call(`/api/public/snapshots/${token}`)).json()) as Record<string, unknown>;
  expect(old).toMatchObject({ requests: null, traces: null, events: null, markers: [], capped: null, patternDetails: [] });
});

test("another workspace's id is refused, a key without the scope is refused, and a members-only link needs a member of its workspace", async () => {
  const { env, call, send, ada, ws } = await setup();
  const snapshot = (await (await send("", "POST", { title: "Errors", visibility: "members", query, range })).json()) as SnapshotBody;
  const token = snapshot.path.slice("/snapshot/".length);

  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const denied = await bob.send(`/api/v1/snapshots/${ws}`);
  expect(denied.status).toBe(403);
  expect(((await denied.json()) as { message: string }).message).toBe("Workspace not found");
  expect((await bob.send(`/api/v1/snapshots/${ws}/${snapshot.id}`, "DELETE")).status).toBe(403);
  // Bob is signed in, but not a member of the snapshot's workspace.
  expect((await call(`/api/public/snapshots/${token}`, { headers: { cookie: bob.cookie } })).status).toBe(401);
  const cy = await testMember(env, app, { email: "cy@example.com", workspace: ada.workspace });
  expect((await call(`/api/public/snapshots/${token}`, { headers: { cookie: cy.cookie } })).status).toBe(200);

  const edited = (await (await cy.send(`/api/v1/snapshots/${ws}/${snapshot.id}`, "PATCH", { title: "Errors!" })).json()) as SnapshotBody;
  expect(edited).toMatchObject({ createdBy: ada.user.id, lastEditedBy: cy.user.id });

  const { secret } = (await (await ada.send(`/api/v1/api-keys/${ws}`, "POST", { name: "ro", scopes: [PermissionScopes.SNAPSHOTS_READ] })).json()) as { secret: string };
  const bearer = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
  expect((await call(`/api/v1/snapshots/${ws}`, { headers: bearer })).status).toBe(200);
  expect((await call(`/api/v1/snapshots/${ws}/${snapshot.id}`, { method: "DELETE", headers: bearer })).status).toBe(403);
});

test("revoking deletes the results under the workspace's prefix, and leaves another workspace's alone", async () => {
  const { env, r2, send, ws } = await setup();
  const mine = (await (await send("", "POST", { title: "Mine", visibility: "public", query, range })).json()) as SnapshotBody;
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const theirs = (await (await bob.send(`/api/v1/snapshots/${bob.workspace.id}`, "POST", { title: "Theirs", visibility: "public", query, range })).json()) as SnapshotBody;
  expect([...r2.map.keys()].sort()).toEqual([`snapshots/${ws}/${mine.id}.json`, `snapshots/${bob.workspace.id}/${theirs.id}.json`].sort());
  // Bob's snapshot is not in Ada's workspace.
  expect((await send(`/${theirs.id}`, "DELETE")).status).toBe(404);
  expect((await send(`/${mine.id}`, "DELETE")).status).toBe(200);
  expect([...r2.map.keys()]).toEqual([`snapshots/${bob.workspace.id}/${theirs.id}.json`]);
});

test("a pattern's frozen events are the query's events that match it, whether its filters combine with and or or", () => {
  const filter = { key: "$metadata.message", type: "string", operation: "regex", value: "^user \\S+ failed$" } as const;
  const pattern = { pattern: "user <*> failed", field: "messageTemplate", templates: [], filter, service: "auth", count: 1, series: [] } as const;
  const own = [
    { key: "service", type: "string", operation: "eq", value: "auth" },
    { key: "level", type: "string", operation: "eq", value: "error" },
  ] as const;
  const request = { view: "events", timeframe: range, parameters: { filters: [...own], filterCombination: "or" } } as const;
  expect(withPatternFilter(request as never, pattern as never).parameters).toEqual({
    filters: [{ kind: "group", filterCombination: "or", filters: [...own] }, filter],
    filterCombination: "and",
  } as never);
  expect(withPatternFilter({ view: "events", timeframe: range } as never, pattern as never).parameters).toEqual({ filters: [filter], filterCombination: "and" });
});

test("the listed traces' spans are read newest first, in batches a read can hold, up to the cap", () => {
  const trace = (id: number, spans: number) => ({ traceId: `t${id}`, spans, traceStartMs: id });
  // 250 small traces: batches of at most 100 traces, the newest first.
  const small = traceBatches(Array.from({ length: 250 }, (_, index) => trace(index, 3)));
  expect(small.map((batch) => batch.length)).toEqual([100, 100, 50]);
  expect(small[0]?.[0]).toBe("t249");
  // Large traces: at most 1,500 spans a batch, and 6,000 in all; one too large for a read is skipped.
  const large = traceBatches([trace(1, 2000), ...Array.from({ length: 20 }, (_, index) => trace(index + 2, 700))]);
  expect(large.map((batch) => batch.length)).toEqual([2, 2, 2, 2]);
  expect(large.flat()).not.toContain("t1");
});

import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { PermissionScopes } from "@loglane/store/permissions";
import type { FilterNode, PatternResult, TelemetryEvent } from "@loglane/telemetry/query";
import { app } from "../app";
import type { Bindings } from "../bindings";
import * as outliers from "../engine/outliers";
import * as patternTokens from "../engine/pattern-tokens";
import * as engine from "../engine/run-query";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";
import { SNAPSHOT_MAX_BYTES, SNAPSHOT_MAX_EVENTS, SNAPSHOT_TRACE_SPANS, snapshotCapture } from "./snapshots";

// What a snapshot freezes, against an engine that answers from events held in memory: the query engine has its own
// tests, and here only what the snapshot asks of it and does with the answers matters.

type Request = Parameters<typeof engine.runQuery>[1];
type Leaf = { key: string; operation: string; value: string };
const STORES = { CLOUDFLARE_ACCOUNT_ID: "acct", BASIN_SQL_TOKEN: "token", ANALYTICS_ENGINE_API_TOKEN: "token" };
const range = { from: Date.now() - 3_600_000, to: Date.now() - 60_000 };

let asked: Request[] = [];
let answer: (request: Request) => object;
beforeEach(() => {
  asked = [];
  spyOn(engine, "runQuery").mockImplementation((async (_deps: unknown, request: Request) => {
    asked.push(request);
    return answer(request);
  }) as never);
});
afterEach(() => mock.restore());

let made = 0;
const event = (traceId: string | undefined, type = "span") =>
  ({ timestamp: range.from + 1000, dataset: "api", source: {}, $metadata: { id: `e${++made}`, type, traceId } }) as unknown as TelemetryEvent;
const page = (events: TelemetryEvent[], limit = events.length) => ({
  events: { events: events.slice(0, limit), series: [], count: events.length, hasMore: events.length > limit },
});
const leaf = (request: Request, at = 0) => request.parameters?.filters?.[at] as Leaf;

test("the traces frozen are whole, the newest that fit, and read in batches the engine can answer", () =>
  hegel.testAsync(
    async (tc) => {
      const size = gs.oneOf(gs.integers({ minValue: 1, maxValue: 5 }), gs.integers({ minValue: 1, maxValue: 1600 }));
      const drawn = tc.draw(
        gs.arrays(gs.record({ spans: size, start: gs.integers({ minValue: 0, maxValue: 50 }), logs: gs.integers({ minValue: 0, maxValue: 3 }), lost: gs.booleans() }), {
          maxSize: 130,
        }),
        "traces",
      );
      // A client picks its trace ids, so one can be the name of something every object has.
      const odd = tc.draw(gs.sampledFrom(["t0", "constructor", "__proto__", "toString"]), "firstId");
      const traces = drawn.map(({ spans, start, ...rest }, index) => ({ ...rest, traceId: index ? `t${index}` : odd, spans, traceStartMs: start }));
      const byId = new Map(traces.map((trace) => [trace.traceId, trace]));
      asked = [];
      answer = (request) => {
        const events = leaf(request)
          .value.split(",")
          .flatMap((id) => {
            const trace = byId.get(id);
            if (!trace) throw new Error(`Nobody listed the trace ${id}`);
            const spans = Array.from({ length: trace.spans - (trace.lost ? 1 : 0) }, () => event(id));
            return [...spans, ...Array.from({ length: trace.logs }, () => event(id, "log"))];
          });
        return page(events, request.limit);
      };
      const frozen = await snapshotCapture.traceEvents(testEnv(STORES), "ws_1", traces, range);

      const batches = asked.map((request) => leaf(request).value.split(","));
      const spansOf = (ids: string[]) => ids.reduce((sum, id) => sum + (byId.get(id)?.spans ?? 0), 0);
      for (const [index, request] of asked.entries()) {
        expect(request).toMatchObject({ workspaceId: "ws_1", view: "events", timeframe: range, limit: SNAPSHOT_MAX_EVENTS });
        expect(leaf(request)).toMatchObject({ key: "$metadata.traceId", operation: "in" });
        expect(batches[index]?.length).toBeLessThanOrEqual(100);
        expect(spansOf(batches[index] ?? [])).toBeLessThanOrEqual(1500);
      }
      const read = batches.flat();
      expect(new Set(read).size).toBe(read.length);
      expect(spansOf(read)).toBeLessThanOrEqual(SNAPSHOT_TRACE_SPANS);
      const starts = read.map((id) => byId.get(id)?.traceStartMs ?? 0);
      expect(starts).toEqual([...starts].sort((a, b) => b - a));
      // A trace small enough to read is left out only when the ones read before it filled the snapshot.
      const unread = traces.filter((trace) => trace.spans <= 1500 && !read.includes(trace.traceId));
      for (const trace of unread) expect(trace.traceStartMs).toBeLessThanOrEqual(starts.at(-1) ?? -1);
      if (unread.length) expect(spansOf(read) + Math.max(...unread.map((trace) => trace.spans))).toBeGreaterThan(SNAPSHOT_TRACE_SPANS);

      const kept = read.filter((id) => !byId.get(id)?.lost);
      expect(Object.keys(frozen).sort()).toEqual(kept.sort());
      for (const [id, events] of Object.entries(frozen)) {
        expect(events).toHaveLength((byId.get(id)?.spans ?? 0) + (byId.get(id)?.logs ?? 0));
        expect(events.every((item) => item.$metadata.traceId === id)).toBe(true);
      }
    },
    { testCases: 60 },
  ));

test("each pattern keeps its own events, in the patterns' order, and one that can't be read costs only itself", () =>
  hegel.testAsync(
    async (tc) => {
      const fails = tc.draw(gs.arrays(gs.sampledFrom(["no", "events", "tokens"] as const), { maxSize: 14 }), "fails");
      const own = tc.draw(gs.arrays(gs.sampledFrom(["service", "level"]), { maxSize: 2 }), "filters");
      const combination = tc.draw(gs.sampledFrom(["and", "or"] as const), "combination");
      const patterns = fails.map(
        (_, index) => ({ pattern: `p${index}`, field: "messageTemplate", filter: { key: "m", operation: "regex", value: `p${index}` } }) as unknown as PatternResult,
      );
      const failing = (pattern: string) => fails[Number(pattern.slice(1))];
      let reading = 0;
      let most = 0;
      answer = () => ({});
      spyOn(engine, "runQuery").mockImplementation((async (_deps: unknown, request: Request) => {
        const filters = request.parameters?.filters as FilterNode[];
        expect(request.parameters?.filterCombination).toBe("and");
        expect(filters).toHaveLength(own.length ? 2 : 1);
        if (own.length) expect(filters[0]).toMatchObject({ kind: "group", filterCombination: combination });
        most = Math.max(most, ++reading);
        await Promise.resolve();
        reading--;
        const pattern = (filters.at(-1) as unknown as Leaf).value;
        if (failing(pattern) === "events") throw new Error("The lake is away");
        return page([event(pattern)]);
      }) as never);
      spyOn(patternTokens, "runPatternTokens").mockImplementation((async (_deps: unknown, request: { pattern: string }) => {
        if (failing(request.pattern) === "tokens") throw new Error("The lake is away");
        return { sampled: 1, matched: 1, tokens: [], of: request.pattern };
      }) as never);
      const filters = own.map((key) => ({ key, type: "string", operation: "eq", value: "x" }) as FilterNode);
      const details = await snapshotCapture.patternDetails(testEnv(STORES), "ws_1", patterns, {
        view: "events",
        timeframe: range,
        parameters: { filters, filterCombination: combination },
      });

      expect(details.map((detail) => detail && [detail.events.events[0]?.$metadata.traceId, (detail.tokens as unknown as { of: string }).of])).toEqual(
        fails.map((fail, index) => (fail === "no" ? [`p${index}`, `p${index}`] : null)),
      );
      expect(most).toBeLessThanOrEqual(5);
    },
    { testCases: 60 },
  ));

function memoryBucket() {
  const objects = new Map<string, string>();
  const bucket = {
    put: async (key: string, value: string) => void objects.set(key, value),
    get: async (key: string) => (objects.has(key) ? { json: async () => JSON.parse(objects.get(key) as string) } : null),
    delete: async (key: string) => void objects.delete(key),
  } as unknown as R2Bucket;
  return { objects, bucket };
}

async function setup(extra: Partial<Bindings> = {}) {
  const { objects, bucket } = memoryBucket();
  const env = testEnv({ ...STORES, SNAPSHOTS: bucket, ...extra });
  const ada = await testMember(env, app);
  const share = (body: object) => ada.send(`/api/v1/snapshots/${ada.workspace.id}`, "POST", { title: "Slow checkout", visibility: "public", range, ...body });
  const open = (path: string, headers: Record<string, string> = {}) =>
    app.request(`https://logs.example.com/api/public${path.replace("/snapshot/", "/snapshots/")}`, { headers }, env, testCtx);
  return { env, objects, ada, share, open };
}
const query = { view: "calculations", calculations: [{ operator: "count" }], filters: [{ key: "level", type: "string", operation: "=", value: "error" }] };

test("results freeze every tab over the shared window, and say which lists were cut", async () => {
  const { ada, share, open } = await setup();
  const listed = Array.from({ length: 100 }, (_, index) => ({ traceId: `t${index}`, spans: 1, traceStartMs: index }));
  const lists: Record<string, object> = {
    calculations: { calculations: [{ alias: "COUNT", series: [], aggregates: [] }] },
    invocations: { invocations: { "r-1": Array.from({ length: engine.MAX_EVENTS_LIMIT }, () => event("t1")) } },
    traces: { traces: listed },
    patterns: {
      patterns: [
        { pattern: "p0", field: "messageTemplate", templates: [], filter: { key: "m", type: "string", operation: "eq", value: "p0" }, service: "api", count: 1, series: [] },
      ],
    },
  };
  answer = (request) => {
    if (request.view !== "events") return lists[request.view] ?? {};
    const traceRead = request.parameters?.filters?.find((filter) => (filter as Leaf).key === "$metadata.traceId") as Leaf | undefined;
    return page(traceRead ? traceRead.value.split(",").map((id) => event(id)) : [event("t1")]);
  };
  spyOn(patternTokens, "runPatternTokens").mockResolvedValue({ sampled: 1, matched: 1, tokens: [] });
  const compared = { selection: { count: 3, sampled: 3 }, baseline: { count: 9, sampled: 9 }, dimensions: [], statistics: {} };
  const compare = spyOn(outliers, "runOutliers").mockResolvedValue(compared as never);
  const marker = await ada.send(`/api/v1/markers/${ada.workspace.id}`, "POST", { name: "Deploy api", type: "deploy", startTime: range.from + 10 });
  expect(marker.status).toBeLessThan(300);

  const selection = { from: range.from + 1000, to: range.to - 1000 };
  const created = await share({ query, outliers: { selection } });
  expect(created.status).toBe(201);
  const { path } = (await created.json()) as { path: string };
  const shown = (await (await open(path)).json()) as Record<string, never>;
  expect(shown).toMatchObject({
    calculations: [{ alias: "COUNT" }],
    outliers: { selection, result: compared },
    events: { count: 1, hasMore: false },
    patterns: [{ pattern: "p0" }],
    patternDetails: [{ events: { count: 1 }, tokens: { sampled: 1 } }],
    markers: [{ name: "Deploy api" }],
    capped: { requests: false, traces: true, requestEvents: true },
  });
  expect(Object.keys(shown.traceEvents as object)).toHaveLength(100);
  expect(compare.mock.calls[0]?.[1]).toMatchObject({ workspaceId: ada.workspace.id, timeframe: range, selection });
  for (const request of asked) expect(request).toMatchObject({ workspaceId: ada.workspace.id, timeframe: range });

  // A query that calculates nothing asks for no calculations.
  asked = [];
  expect((await share({ query: { ...query, view: "events", calculations: [] } })).status).toBe(201);
  expect(asked.map((request) => request.view)).not.toContain("calculations");
});

test("a trace or a request is read by its own id, and says when it was cut", async () => {
  const { share, open } = await setup();
  for (const [kind, field, key] of [
    ["trace", "traceId", "$metadata.traceId"],
    ["request", "requestId", "$metadata.requestId"],
  ] as const) {
    asked = [];
    answer = (request) =>
      page(
        Array.from({ length: SNAPSHOT_MAX_EVENTS + 1 }, () => event("x,y")),
        request.limit,
      );
    const { path } = (await (await share({ kind, [field]: "x,y" })).json()) as { path: string };
    expect(asked).toHaveLength(1);
    expect(asked[0]?.parameters?.filters).toEqual([{ key, type: "string", operation: "eq", value: "x,y" }]);
    const shown = (await (await open(path)).json()) as { events: unknown[]; truncated: boolean };
    expect(shown.truncated).toBe(true);
    expect(shown.events).toHaveLength(SNAPSHOT_MAX_EVENTS);
  }
});

test("results past the size limit drop the traces' and patterns' events first, and are refused if still too large", async () => {
  const { objects, share, open } = await setup();
  const large = "x".repeat(SNAPSHOT_MAX_BYTES);
  const run = spyOn(snapshotCapture, "run").mockResolvedValue({ calculations: [], outliers: null, traceEvents: { t1: [{ ...event("t1"), source: large }] } } as never);
  const created = await share({ query });
  expect(created.status).toBe(201);
  expect(await (await open(((await created.json()) as { path: string }).path)).json()).toMatchObject({ traceEvents: {}, patternDetails: [] });

  run.mockResolvedValue({ calculations: [{ alias: large, series: [], aggregates: [] }], outliers: null, traceEvents: {} } as never);
  const refused = await share({ query });
  expect(refused.status).toBe(400);
  expect(((await refused.json()) as { message: string }).message).toContain("Narrow the query");
  answer = () => page([{ ...event("t1"), source: large } as never]);
  const trace = await share({ kind: "trace", traceId: "t1" });
  expect(trace.status).toBe(400);
  expect(((await trace.json()) as { message: string }).message).toContain("Copy its link");
  expect(objects.size).toBe(1);
});

test("a link that can't be recorded leaves no results behind", async () => {
  const { objects, share } = await setup();
  answer = () => page([event("t1")]);
  expect((await share({ kind: "trace", traceId: "t1", expiresAt: 1 })).status).toBe(400);
  expect(objects.size).toBe(0);
});

test("only a member, or a key of the workspace that may read snapshots, is shown what members see", async () => {
  const { env, ada, share, open } = await setup();
  answer = () => page([event("the-trace")]);
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const key = async (of: typeof ada, scope: string) => {
    const made = (await (await of.send(`/api/v1/api-keys/${of.workspace.id}`, "POST", { name: "k", scopes: [scope] })).json()) as { secret: string };
    return { authorization: `Bearer ${made.secret}` };
  };
  const viewers: Array<[who: string, headers: Record<string, string>, member: boolean]> = [
    ["user", { cookie: ada.cookie }, true],
    ["api_key", await key(ada, PermissionScopes.SNAPSHOTS_READ), true],
    ["anonymous", await key(ada, PermissionScopes.SNAPSHOTS_WRITE), false],
    ["anonymous", await key(bob, PermissionScopes.SNAPSHOTS_READ), false],
    ["anonymous", { cookie: bob.cookie }, false],
    ["anonymous", {}, false],
  ];
  for (const visibility of ["public", "members"]) {
    const { path } = (await (await share({ kind: "trace", traceId: "the-trace", visibility })).json()) as { path: string };
    for (const [who, headers, member] of viewers) {
      const seen = (await sentEvents(env, "query_snapshot.viewed")).length;
      const response = await open(path, headers);
      const views = (await sentEvents(env, "query_snapshot.viewed")).slice(seen);
      if (visibility === "members" && !member) {
        expect(response.status).toBe(401);
        expect(await response.text()).not.toContain("the-trace");
        expect(views).toEqual([]);
        continue;
      }
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ member, subject: member ? "the-trace" : null, workspaceSlug: member ? ada.workspace.slug : null });
      expect(views).toHaveLength(1);
      expect(views[0]).toMatchObject({ actor: { type: who }, data: { member } });
      expect(JSON.stringify(views)).not.toContain(path.slice("/snapshot/".length));
    }
  }
});

test("a link is rate limited per address, and still opens when the limiter is away", async () => {
  const limit = mock(async (_: { key: string }) => ({ success: true }));
  const { objects, share, open } = await setup({ SHARE_RATE_LIMITER: { limit } as never });
  answer = () => page([event("t1")]);
  const { path } = (await (await share({ kind: "trace", traceId: "t1" })).json()) as { path: string };
  expect((await open(path, { "cf-connecting-ip": "192.0.2.1" })).status).toBe(200);
  const key = limit.mock.calls[0]?.[0].key ?? "";
  expect(key).toStartWith("192.0.2.1:");
  expect(key).not.toContain(path.slice("/snapshot/".length));
  limit.mockResolvedValueOnce({ success: false });
  expect((await open(path)).status).toBe(429);
  limit.mockRejectedValueOnce(new Error("away"));
  expect((await open(path)).status).toBe(200);

  // A row whose results are gone is a link that does not exist.
  objects.clear();
  expect((await open(path)).status).toBe(404);
});

import { describe, expect, test } from "bun:test";
import { brotliCompressSync } from "node:zlib";
import { createTelemetryToken } from "@loglane/store/telemetry-tokens";
import { createUser } from "@loglane/store/users";
import { createWorkspace } from "@loglane/store/workspaces";
import type { TelemetryLakeRow } from "@loglane/receptors/processor";
import { gzipSync } from "fflate";
import { fakeWorkspaceNamespace } from "../../../../packages/durable-workspaces/test/fake-namespace";
import { memoryKv } from "../../../../packages/durable-workspaces/test/store";
import { testD1 } from "../../../../packages/store/test/d1";
import type { IngestBindings } from "../bindings";
import worker, { route } from "../index";
import { unixNano } from "./convert";
import { parseEnvelope } from "./envelope";
import { matchSentry } from "./index";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const HOST = "https://events.logs.example.com";
const TRACE = "e38824ac2c424cb6ac4b24ec022c3650";
const now = Date.now() / 1000;

async function setup(overrides: Record<string, unknown> = {}) {
  const KV = memoryKv();
  const DO_INDEX = testD1("drizzle-index");
  const DB = testD1();
  const user = await createUser({ DB } as never, { email: "ada@example.com", source: "email", emailVerified: true, name: "Ada" });
  const { id: workspaceId } = await createWorkspace({ DB, DO_INDEX } as never, { name: "Acme", slug: "acme", ownerId: user.id });
  const { secret } = await createTelemetryToken({ DB } as never, { workspaceId, name: "t", createdBy: user.id });
  const rows: TelemetryLakeRow[] = [];
  const env = {
    DB,
    DO_INDEX,
    KV,
    DurableWorkspace: fakeWorkspaceNamespace({ KV, DO_INDEX }),
    INTERNAL_EVENTS: { send: async () => {}, sendBatch: async () => {} },
    TELEMETRY_PIPELINE: { send: async (sent: TelemetryLakeRow[]) => void rows.push(...sent) },
    ...overrides,
  } as unknown as IngestBindings;
  const post = (body: Uint8Array | string, options: { path?: string; headers?: Record<string, string>; key?: string | null } = {}) => {
    const key = options.key === undefined ? secret : options.key;
    const auth: Record<string, string> = key ? { "x-sentry-auth": `Sentry sentry_key=${key}, sentry_version=7, sentry_client=sentry.python/3.1.0` } : {};
    return worker.fetch(
      new Request(`${HOST}${options.path ?? "/shop/web/api/1/envelope/"}`, { method: "POST", body: body as BodyInit, headers: { ...auth, ...options.headers } }),
      env,
      ctx,
    );
  };
  return { post, rows, secret };
}

const envelope = (...items: Array<[type: string, payload: unknown]>) =>
  [JSON.stringify({ event_id: "ec6910d77a0f4a19a1fc9239a56e47ed" }), ...items.flatMap(([type, payload]) => [JSON.stringify({ type }), JSON.stringify(payload)])].join("\n");

const attributes = (row: TelemetryLakeRow | undefined): Record<string, unknown> =>
  Object.fromEntries([...(row?.attrNames ?? []).map((name, i) => [name, row?.attrValues[i]]), ...(row?.numAttrNames ?? []).map((name, i) => [name, row?.numAttrValues[i]])]);

const frame = (name: string, line: number, file = "/app/pay.js") => ({
  filename: file,
  function: name,
  lineno: line,
  colno: 3,
  context_line: "const key = 'secret-line'",
  vars: { password: "hunter2" },
});
const error = {
  event_id: "ec6910d77a0f4a19a1fc9239a56e47ed",
  timestamp: now,
  platform: "node",
  environment: "production",
  release: "shop@1.2.3",
  transaction: "POST /checkout",
  exception: {
    values: [
      { type: "TypeError", value: "card reader offline", stacktrace: { frames: [frame("main", 1), frame("readCard", 2)] } },
      { type: "RangeError", value: "Payment 1234 failed", stacktrace: { frames: [frame("main", 1), frame("chargeCard", 9)] }, mechanism: { type: "generic", handled: false } },
    ],
  },
  contexts: { trace: { trace_id: TRACE, span_id: "af4952797c173f77" }, runtime: { name: "node", version: "v22" } },
  tags: { team: "payments" },
  extra: { attempt: 3 },
  user: { id: "42", ip_address: "{{auto}}" },
  breadcrumbs: [{ timestamp: now, category: "fetch", data: { method: "GET", url: "/cart", status_code: 200, body: "private" } }],
};

describe("where a DSN sends", () => {
  test("the path names the dataset and the service, and either can be left out", () => {
    expect(matchSentry("/shop/web/api/1/envelope/")).toEqual({ dataset: "shop", service: "web", endpoint: "envelope" });
    expect(matchSentry("/shop/api/42/envelope")).toEqual({ dataset: "shop", service: undefined, endpoint: "envelope" });
    expect(matchSentry("/api/1/store/")).toEqual({ dataset: undefined, service: undefined, endpoint: "store" });
    for (const path of ["/v1/shop/web", "/v1/api/1", "/hb/abcdefgh12", "/api/x/envelope/", "/a/b/c/api/1/envelope/"]) expect(matchSentry(path)).toBeNull();
  });

  test("it is routed on the events host and under /events/, and nowhere else", () => {
    const to = (url: string) => route(new Request(url, { method: "POST" }));
    expect(to(`${HOST}/shop/web/api/1/envelope/`)?.receptor).toBe("sentry");
    expect(to("http://localhost:8788/events/shop/web/api/1/envelope/")?.receptor).toBe("sentry");
    expect(to("https://otel.logs.example.com/shop/web/api/1/envelope/")?.receptor).toBe("otel-http");
    expect(to(`${HOST}/v1/shop/web`)?.receptor).toBe("http");
  });
});

describe("envelopes", () => {
  test("an item is as long as its header says, in bytes, whatever it holds", () => {
    const payload = JSON.stringify({ message: "caffè\n" });
    const length = new TextEncoder().encode(payload).length;
    const bytes = new TextEncoder().encode(`{}\n{"type":"attachment","length":5}\na\n\n{b\n{"type":"event","length":${length}}\n${payload}\n{"type":"event"}\n{"message":"two"}`);
    expect(parseEnvelope(bytes)?.items.map((item) => item.payload.message)).toEqual(["caffè\n", "two"]);
  });

  test("an unreadable item is counted and the others are kept", () => {
    const parsed = parseEnvelope(new TextEncoder().encode('{}\n{"type":"event"}\nnot json\n{"type":"event"}\n{"message":"two"}\n'));
    expect([parsed?.items.length, parsed?.unreadable]).toEqual([1, 1]);
    expect(parseEnvelope(new TextEncoder().encode("hello"))).toBeNull();
  });

  test("times are seconds or a date, in UTC when it has no offset", () => {
    expect(unixNano(1798057574.28)).toBe("1798057574280000000");
    expect(unixNano("2026-12-23T20:26:23.680Z")).toBe("1798057583680000000");
    expect(unixNano("2026-12-23T20:26:23.680")).toBe("1798057583680000000");
    expect(unixNano("soon")).toBeUndefined();
  });
});

describe("errors", () => {
  test("two builds of a minified app are one issue when their source maps are uploaded", async () => {
    const ids = ["11111111-52c4-4d0e-9a51-0c6f2f3b8a11", "22222222-52c4-4d0e-9a51-0c6f2f3b8a11"];
    // The code that fails is at column 0 of the first build and at column 8 of the second.
    const maps = ids.map((_, build) => ({ version: 3, sources: ["../src/cart.ts"], names: [], mappings: build ? "QAIA" : "AAIA" }));
    const get = async (key: string) => {
      const map = maps[ids.findIndex((id) => key.endsWith(`/${id}.json`))];
      return map ? { size: 100, json: async () => map } : null;
    };
    const { post, rows } = await setup({ SOURCE_MAPS: { get } });
    for (const [build, id] of ids.entries()) {
      const file = `https://shop.example.com/assets/${build ? "main" : "index"}.js`;
      const stacktrace = { frames: [{ filename: file, function: build ? "e" : "t", lineno: 1, colno: build * 8 + 1 }] };
      const event = { platform: "javascript", timestamp: now, exception: { values: [{ type: "TypeError", value: "no card", stacktrace }] } };
      await post(envelope(["event", { ...event, debug_meta: { images: [{ type: "sourcemap", code_file: file, debug_id: id }] } }]));
    }
    expect(rows.map((row) => attributes(row)["exception.stacktrace"])).toEqual(Array(2).fill("TypeError: no card\n    at src/cart.ts:5:1"));
    expect(rows[0]?.issueId).toBeString();
    expect(rows[1]?.issueId).toBe(rows[0]?.issueId as string);
  });

  test("an error is an issue occurrence with its trace, release and stack", async () => {
    const { post, rows } = await setup();
    const response = await post(envelope(["event", error]));
    expect([response.status, await response.json()]).toEqual([200, { id: error.event_id }]);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      dataset: "shop",
      service: "web",
      level: "error",
      traceId: TRACE,
      spanId: "af4952797c173f77",
      environment: "production",
      version: "shop@1.2.3",
      isError: true,
    });
    expect(row?.issueId).toMatch(/^iss_/);
    const values = attributes(row);
    expect(values).toMatchObject({ "exception.type": "RangeError", "exception.message": "Payment 1234 failed", "tags.team": "payments", "extra.attempt": 3, "user.id": "42" });
    expect(values["exception.stacktrace"]).toBe(
      [
        "RangeError: Payment 1234 failed",
        "    at chargeCard (/app/pay.js:9:3)",
        "    at main (/app/pay.js:1:3)",
        "Caused by: TypeError: card reader offline",
        "    at readCard (/app/pay.js:2:3)",
        "    at main (/app/pay.js:1:3)",
      ].join("\n"),
    );
    expect(values["user.ip_address"]).toBeUndefined();
  });

  test("source lines, local variables and breadcrumb bodies are never stored", async () => {
    const { post, rows } = await setup();
    await post(envelope(["event", error]));
    expect(JSON.stringify(rows)).not.toMatch(/hunter2|secret-line|private/);
    expect(attributes(rows[0])["sentry.breadcrumbs"]).toContain("fetch GET /cart 200");
  });

  test("the same bug is one issue, whatever its ids and line numbers", async () => {
    const { post, rows } = await setup();
    const again = structuredClone(error);
    const last = again.exception.values[1];
    if (last) {
      last.value = "Payment 99 failed";
      for (const item of last.stacktrace.frames) item.lineno += 40;
    }
    await post(envelope(["event", error]));
    await post(envelope(["event", again]));
    expect(new Set(rows.map((row) => row.issueId)).size).toBe(1);
  });

  test("a Python stack reads as Python prints it", async () => {
    const { post, rows } = await setup();
    const frames = [
      { abs_path: "/app/main.py", filename: "main.py", function: "<module>", lineno: 3 },
      { abs_path: "/app/bill.py", filename: "bill.py", function: "charge", lineno: 8 },
    ];
    // Python sends microseconds. The time is the current one because ingest drops events that are too old.
    const timestamp = new Date().toISOString().replace("Z", "999Z");
    await post(envelope(["event", { timestamp, platform: "python", exception: { values: [{ type: "ValueError", value: "unpaid", stacktrace: { frames } }] } }]), {
      headers: {},
    });
    expect(attributes(rows[0])["exception.stacktrace"]).toBe(
      ["Traceback (most recent call last):", '  File "/app/main.py", line 3, in <module>', '  File "/app/bill.py", line 8, in charge', "ValueError: unpaid"].join("\n"),
    );
  });

  test("a captured message is a log at its own level, not an issue, though it has a stack", async () => {
    const { post, rows } = await setup();
    const exception = { values: [{ value: "cache rebuilt", stacktrace: { frames: [frame("main", 1)] }, mechanism: { synthetic: true } }] };
    await post(envelope(["event", { timestamp: now, level: "info", message: "cache rebuilt", exception }]));
    expect(rows[0]).toMatchObject({ level: "info", message: "cache rebuilt" });
    expect(rows[0]?.issueId).toBeUndefined();
  });

  test("an event far over the size limit is cut, not refused", async () => {
    const { post, rows } = await setup();
    const extra = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`field${i}`, "x".repeat(5_000)]));
    await post(envelope(["event", { ...error, extra }]));
    expect(rows[0]?.issueId).toMatch(/^iss_/);
  });
});

describe("logs and traces", () => {
  const typed = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value, type: "string" }]));

  test("streamed spans and logs keep their ids, and join the trace the errors are in", async () => {
    const { post, rows } = await setup();
    const common = { "sentry.release": "shop@1.2.3", "sentry.environment": "production" };
    const root = { name: "POST /checkout", span_id: "af4952797c173f77", trace_id: TRACE, start_timestamp: now - 0.02, end_timestamp: now, status: "ok" };
    const child = { ...root, name: "SELECT 1", span_id: "864a835bf1d0a765", parent_span_id: "af4952797c173f77", status: "error" };
    await post(
      envelope(
        [
          "span",
          {
            version: 2,
            items: [
              { ...child, attributes: typed({ ...common, "sentry.op": "db.query" }) },
              { ...root, attributes: typed({ ...common, "sentry.op": "http.server" }) },
            ],
          },
        ],
        [
          "log",
          { version: 2, items: [{ timestamp: now, level: "warn", body: "stock low", trace_id: TRACE, attributes: { sku: { value: "abc", type: "string" }, ...typed(common) } }] },
        ],
      ),
    );
    expect(rows.map((row) => [row.type, row.type === "span" && row.kind, row.service, row.version, row.traceId])).toEqual([
      ["log", false, "web", "shop@1.2.3", TRACE],
      ["span", "client", "web", "shop@1.2.3", TRACE],
      ["span", "server", "web", "shop@1.2.3", TRACE],
    ]);
    expect(rows[0]).toMatchObject({ level: "warn", message: "stock low" });
    expect(rows[1]).toMatchObject({ spanName: "SELECT 1", parentSpanId: "af4952797c173f77", isError: true });
    expect(rows[2]?.durationMs).toBeCloseTo(20, 0);
    expect(attributes(rows[0]).sku).toBe("abc");
  });

  test("a transaction is its own span and one for each span in it", async () => {
    const { post, rows } = await setup();
    const spans = [
      {
        span_id: "864a835bf1d0a765",
        parent_span_id: "af4952797c173f77",
        trace_id: TRACE,
        op: "http.client",
        description: "GET /rates",
        start_timestamp: now - 0.01,
        timestamp: now,
      },
      { op: "broken" },
    ];
    const trace = { trace_id: TRACE, span_id: "af4952797c173f77", op: "queue.process", status: "not_found" };
    await post(envelope(["transaction", { type: "transaction", transaction: "bill", start_timestamp: now - 1, timestamp: now, contexts: { trace }, spans }]));
    expect(rows.map((row) => [row.spanName, row.kind, row.parentSpanId, row.isError])).toEqual([
      ["bill", "consumer", undefined, false],
      ["GET /rates", "client", "af4952797c173f77", false],
    ]);
  });
});

describe("requests", () => {
  test("the key is read from the query too, as browsers send it, and the answer can be read from any origin", async () => {
    const { post, rows, secret } = await setup();
    const response = await post(envelope(["event", error]), { key: null, path: `/shop/web/api/1/envelope/?sentry_version=7&sentry_key=${secret}` });
    expect([response.status, response.headers.get("access-control-allow-origin")]).toEqual([200, "*"]);
    expect(rows).toHaveLength(1);
  });

  test("without a valid key nothing is stored", async () => {
    const { post, rows } = await setup();
    expect((await post(envelope(["event", error]), { key: null })).status).toBe(401);
    expect((await post(envelope(["event", error]), { key: `lli_${"0".repeat(48)}` })).status).toBe(401);
    expect(rows).toHaveLength(0);
  });

  test("the rate limit counts the key", async () => {
    const keys: string[] = [];
    const TOKEN_RATE_LIMITER = {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success: false };
      },
    };
    const { post, secret } = await setup({ TOKEN_RATE_LIMITER });
    expect((await post(envelope(["event", error]))).status).toBe(429);
    expect(keys).toEqual([secret]);
  });

  test("gzip and brotli bodies are read", async () => {
    const { post, rows } = await setup();
    const body = new TextEncoder().encode(envelope(["event", error]));
    expect((await post(gzipSync(body), { headers: { "content-encoding": "gzip" } })).status).toBe(200);
    expect((await post(new Uint8Array(brotliCompressSync(body)), { headers: { "content-encoding": "br" } })).status).toBe(200);
    expect((await post(body, { headers: { "content-encoding": "br" } })).status).toBe(400);
    expect(rows).toHaveLength(2);
  });

  test("what Loglane does not store is accepted, so the SDK carries on", async () => {
    const { post, rows } = await setup();
    expect((await post(envelope(["session", { sid: "1" }], ["client_report", {}]))).status).toBe(200);
    expect(rows).toHaveLength(0);
  });

  test("the old store endpoint takes one event", async () => {
    const { post, rows } = await setup();
    expect((await post(JSON.stringify(error), { path: "/api/1/store/" })).status).toBe(200);
    expect(rows[0]).toMatchObject({ dataset: "sentry" });
  });
});

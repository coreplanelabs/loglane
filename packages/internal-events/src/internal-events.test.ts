import { expect, test } from "bun:test";
import { auditRecord } from "./audit";
import { consumeInternalEvents } from "./consumer";
import { type BaseInternalEvent, blankInternalEventContext, emit, emitMany, isInternalEventType } from "./index";
import { analyticsRecord } from "./analytics-record";

function fakeQueue() {
  const sent: BaseInternalEvent[] = [];
  const batches: number[] = [];
  return {
    sent,
    batches,
    queue: {
      send: async (body: BaseInternalEvent) => void sent.push(body),
      sendBatch: async (messages: { body: BaseInternalEvent }[]) => {
        batches.push(messages.length);
        sent.push(...messages.map((message) => message.body));
      },
    } as unknown as Queue<BaseInternalEvent>,
  };
}

const event = (overrides: Partial<BaseInternalEvent> = {}): BaseInternalEvent => ({
  type: "dashboard.created",
  origin: "web",
  actor: { type: "user", id: "user_1", email: "ada@example.com", name: "Ada" },
  workspaceId: "ws_1",
  resource: { type: "dashboard", id: "dsh_1" },
  context: { ...blankInternalEventContext("req_1"), clientIp: "203.0.113.9", userAgent: "Mozilla" },
  data: { dashboard: { id: "dsh_1", name: "Checkout", description: "Mail ada@example.com", widgets: [{ query: { where: "x" } }] } },
  ...overrides,
});

test("emit stamps an id, a timestamp and the build, and sends to the queue", async () => {
  const { queue, sent } = fakeQueue();
  await emit({ INTERNAL_EVENTS: queue, CF_VERSION_METADATA: { id: "v1", tag: "", timestamp: "2026-12-09T00:00:00Z" } }, event(), { awaitDelivery: true });
  expect(sent).toHaveLength(1);
  expect(sent[0]?.id).toStartWith("evt_");
  expect(sent[0]?.timestamp).toBeGreaterThan(0);
  expect(Object.keys(sent[0]?.data ?? {})[0]).toBe("build");
  expect((sent[0]?.data.build as { version: string } | undefined)?.version).toBe("v1");
});

test("emit without a queue drops the event without throwing", async () => {
  await emit({}, event(), { awaitDelivery: true });
});

test("emitMany sends batches of at most 50", async () => {
  const { queue, sent, batches } = fakeQueue();
  await emitMany(
    { INTERNAL_EVENTS: queue },
    Array.from({ length: 120 }, () => event()),
    { awaitDelivery: true },
  );
  expect(sent).toHaveLength(120);
  expect(batches).toEqual([50, 50, 20]);
  expect(new Set(sent.map((e) => e.id)).size).toBe(120);
});

test("an event over the message size is sent without its payload", async () => {
  const { queue, sent } = fakeQueue();
  await emit({ INTERNAL_EVENTS: queue }, event({ data: { blob: "x".repeat(200_000) } }), { awaitDelivery: true });
  expect(sent[0]?.data.truncated).toBe(true);
  expect(sent[0]?.data.blob).toBeUndefined();
  expect(sent[0]?.resource.id).toBe("dsh_1");
});

test("the registry knows every event type", () => {
  expect(isInternalEventType("workspace.created")).toBe(true);
  expect(isInternalEventType("telemetry.query_executed")).toBe(true);
  expect(isInternalEventType("workspace.exploded")).toBe(false);
});

test("the copy shipped to Polylane keeps ids, enums and numbers, and drops everything else outright", () => {
  const record = analyticsRecord({ ...event(), id: "evt_1", timestamp: 1, context: { ...event().context, city: "London", country: "GB" } });
  expect(record.actor).toEqual({ type: "user", id: "user_1" });
  expect(record.context).toEqual({ country: "GB", requestId: "req_1" });
  expect(record.data).toEqual({ dashboard: { widgetsCount: 1 } });
  expect(JSON.stringify(record)).not.toContain("redacted");
  expect(JSON.stringify(record)).not.toContain("ada@example.com");
});

const leaks: Array<[string, Partial<BaseInternalEvent>, Record<string, unknown>, string[]]> = [
  [
    "a marker keeps its type and ids, not its service, release, repository or metadata",
    {
      type: "marker.created",
      resource: { type: "marker", id: "mrk_19b0c4e5a1f2h8t2" },
      data: {
        marker: {
          id: "mrk_19b0c4e5a1f2h8t2",
          name: "deploy v2",
          type: "deployment",
          service: "checkout-api",
          environment: "prod",
          release: "v2.3.1",
          repository: "acme/checkout",
          commit: "abc123",
          ref: "main",
          author: "ada",
          startTime: 5,
          metadata: { ticket: "SEC-991 rotate stripe key" },
        },
      },
    },
    { marker: { id: "mrk_19b0c4e5a1f2h8t2", type: "deployment", startTime: 5 } },
    ["checkout", "SEC-991", "prod", "v2.3.1", "ada", "abc123"],
  ],
  [
    "a dataset keeps its id and counts, not its name, rules or scrub keys",
    {
      type: "dataset.updated",
      resource: { type: "dataset", id: "billing" },
      data: {
        dataset: { id: "dst_19b0c4e5a1f2h8t2", slug: "billing", enabled: true, scrubKeys: ["customer_ssn"], rules: [{ conditions: [{ value: "/admin/payroll" }] }] },
        changes: ["rules"],
      },
    },
    { dataset: { id: "dst_19b0c4e5a1f2h8t2", enabled: true, scrubKeysCount: 1, rulesCount: 1 }, changes: ["rules"] },
    ["billing", "customer_ssn", "payroll"],
  ],
  [
    "an issue keeps its id and count, not its exception, culprit, message or service",
    {
      type: "issue.detected",
      resource: { type: "issue", id: "iss_19b0c4e5a1f2h8t2" },
      data: {
        issue: { id: "iss_19b0c4e5a1f2h8t2", exceptionType: "PaymentDeclinedError", culprit: "chargeCustomer (/srv/billing/charge.ts)", message: "declined for bob", count: 3 },
        dataset: "billing",
        service: "billing",
      },
    },
    { issue: { id: "iss_19b0c4e5a1f2h8t2", count: 3 } },
    ["Payment", "charge", "bob", "billing"],
  ],
  [
    "a destination keeps its kind, not its recipients or webhook host",
    {
      type: "destination.created",
      resource: { type: "destination", id: "dest_19b0c4e5a1f2h8t2" },
      data: { destination: { id: "dest_19b0c4e5a1f2h8t2", name: "On-call", kind: "email", config: { to: ["oncall@acme.com"], urlHost: "hooks.slack.com" } } },
    },
    { destination: { id: "dest_19b0c4e5a1f2h8t2", kind: "email" } },
    ["oncall", "slack", "On-call"],
  ],
  [
    "a query run keeps its kind and timings, not its datasets or error",
    {
      type: "telemetry.query_executed",
      resource: { type: "workspace", id: "ws_19b0c4e5a1f2h8t2" },
      data: { kind: "query", datasets: ["billing"], view: "events", timeframeMs: 60, durationMs: 9, ok: false, error: "column payroll not found" },
    },
    { kind: "query", datasetsCount: 1, view: "events", timeframeMs: 60, durationMs: 9, ok: false },
    ["billing", "payroll"],
  ],
  [
    "a page view keeps its route pattern, not its path, referrer or title",
    {
      type: "page.viewed",
      resource: { type: "page", id: "/:workspace/dashboards/:id" },
      data: { path: "/acme/dashboards/dsh_1", route: "/:workspace/dashboards/:id", referrer: "/acme", title: "Payroll" },
    },
    { route: "/:workspace/dashboards/:id" },
    ["acme", "Payroll"],
  ],
];

for (const [name, overrides, data, absent] of leaks) {
  test(name, () => {
    const record = analyticsRecord({ ...event(), ...overrides } as BaseInternalEvent);
    expect(record.data).toEqual(data);
    const text = JSON.stringify(record);
    for (const value of absent) expect(text).not.toContain(value);
  });
}

const ID = "19b0c4e5a1f2h8t2efn8csrh";

test("every kind of Loglane id is kept: two-part prefixes, MCP sessions, session refs", () => {
  const token = analyticsRecord({
    ...event(),
    type: "telemetry_token.created",
    resource: { type: "telemetry_token", id: `tt_id_${ID}` },
    data: { token: { id: `tt_id_${ID}`, name: "prod", hint: "lli_59c7…1a82" } },
  });
  expect(token.resource).toEqual({ type: "telemetry_token", id: `tt_id_${ID}` });
  expect(token.data).toEqual({ token: { id: `tt_id_${ID}` } });
  const mcp = analyticsRecord({
    ...event(),
    type: "mcp_session.created",
    resource: { type: "mcp_session", id: `mcpc_${ID}.0d23931865` },
    data: { clientName: "Claude Code", clientVersion: "1.0" },
  });
  expect(mcp.resource.id).toBe(`mcpc_${ID}.0d23931865`);
  expect(mcp.data).toEqual({ clientName: "Claude Code", clientVersion: "1.0" });
  const session = analyticsRecord({
    ...event(),
    type: "session.created",
    resource: { type: "session", id: "02ec40890566" },
    data: { session: { ref: "02ec40890566", expiresAt: 9 }, method: "email" },
  });
  expect(session.resource.id).toBe("02ec40890566");
  expect(session.data).toEqual({ session: { ref: "02ec40890566", expiresAt: 9 }, method: "email" });
});

test("a slug shaped like an id is not one", () => {
  for (const id of ["prod_billing_service", "dsh_1", "acme_19b0c4e5a1f2h8t2", "dsh_payroll2026report"]) {
    expect(analyticsRecord({ ...event(), resource: { type: "dashboard", id } }).resource).toEqual({ type: "dashboard" });
  }
});

test("a CLI session's client name is the user's machine, an MCP client's is its software", () => {
  const cli = analyticsRecord({
    ...event(),
    type: "cli_session.approved",
    resource: { type: "cli_session", id: "eb1426dd720d" },
    data: { clientName: "adas-macbook", workspaceId: `ws_${ID}` },
  });
  expect(cli.data).toEqual({ workspaceId: `ws_${ID}` });
  expect(cli.resource).toEqual({ type: "cli_session", id: "eb1426dd720d" });
});

test("a query keeps its view, window and operators, not its keys, values, datasets or search", () => {
  const record = analyticsRecord({
    ...event(),
    type: "alert_rule.created",
    resource: { type: "alert_rule", id: `alr_${ID}` },
    data: {
      rule: {
        id: `alr_${ID}`,
        name: "Errors",
        threshold: 50000,
        query: {
          view: "calculations",
          range: { kind: "relative", ms: 3600000 },
          filterCombination: "and",
          datasets: ["billing"],
          calculations: [{ operator: "p99", key: "payroll.amount", alias: "Payroll p99" }, { operator: "acme" }],
          filters: [{ key: "user.email", type: "string", operation: "eq", value: "vip@acme.com" }],
          groupBys: [{ type: "string", value: "customer.name" }],
          needle: { value: "acme corp" },
          orderBy: { value: "customer.name", order: "desc" },
          limit: 10,
        },
      },
    },
  });
  expect(record.data).toEqual({
    rule: {
      id: `alr_${ID}`,
      query: {
        view: "calculations",
        range: { kind: "relative", ms: 3600000 },
        filterCombination: "and",
        limit: 10,
        calculations: ["p99"],
        filterOperations: ["eq"],
        filtersCount: 1,
        datasetsCount: 1,
        groupBysCount: 1,
        needle: true,
        order: "desc",
      },
    },
  });
});

test("a query stored as any JSON gives away neither its keys nor its values", () => {
  const record = analyticsRecord({
    ...event(),
    type: "saved_query.created",
    resource: { type: "saved_query", id: `qry_${ID}` },
    data: {
      query: {
        id: `qry_${ID}`,
        query: { view: "acme-payroll", range: { kind: "acme" }, filterCombination: "acme", acmeRevenue: 5, type: "acme", status: "acme", nested: { kind: "acme" } },
      },
    },
  });
  expect(JSON.stringify(record)).not.toMatch(/acme/i);
});

test("an incident's reading and threshold, and the deployer's version tag, stay home", () => {
  const record = analyticsRecord({
    ...event(),
    type: "incident.opened",
    data: { build: { worker: "loglane-api", version: "v1", versionTag: "acme-prod" }, incident: { id: `inc_${ID}`, lastValue: 812.5, threshold: 500 } },
  });
  expect(record.data).toEqual({ build: { worker: "loglane-api", version: "v1" }, incident: { id: `inc_${ID}` } });
});

test("an incident keeps what opened it", () => {
  const record = analyticsRecord({
    ...event(),
    type: "incident.opened",
    resource: { type: "incident", id: `inc_${ID}` },
    data: { incident: { id: `inc_${ID}`, sourceKind: "heartbeat", sourceId: `hb_${ID}`, title: "Nightly backup", groupKey: "region=eu" } },
  });
  expect(record.data).toEqual({ incident: { id: `inc_${ID}`, sourceKind: "heartbeat", sourceId: `hb_${ID}` } });
});

test("a marker's type and source are kept only when they are Loglane's own", () => {
  const marker = (type: string, source: string) =>
    analyticsRecord({ ...event(), type: "marker.created", resource: { type: "marker", id: `mrk_${ID}` }, data: { marker: { id: `mrk_${ID}`, type, source, tags: ["eu"] } } }).data;
  expect(marker("deployment", "github-actions")).toEqual({ marker: { id: `mrk_${ID}`, type: "deployment", source: "github-actions" } });
  expect(marker("payroll-cutover", "jenkins-acme")).toEqual({ marker: { id: `mrk_${ID}` } });
});

test("a tool or command keeps its name, never a filled-in path or a flag's value", () => {
  const tool = (name: string) =>
    analyticsRecord({ ...event(), type: "mcp_tool.denied", resource: { type: "mcp_tool", id: name }, data: { tool: name, reason: "forbidden", detail: "Workspace not found" } });
  expect(tool("GET /api/v1/datasets/{workspaceId}/{slug}").data).toEqual({ tool: "GET /api/v1/datasets/{workspaceId}/{slug}", reason: "forbidden" });
  expect(tool("GET /api/v1/datasets/ws_1/billing?limit=5").data).toEqual({ reason: "forbidden" });
  const cli = analyticsRecord({
    ...event(),
    type: "cli.command_received",
    resource: { type: "cli_command", id: "markers create" },
    data: { command: "markers create", flags: ["--name", "--json"], version: "0.1.0" },
  });
  expect(cli.data).toEqual({ command: "markers create", flags: ["--name", "--json"], version: "0.1.0" });
  expect(analyticsRecord({ ...event(), data: { flags: ["--name=Payroll"] } }).data).toEqual({ flagsCount: 1 });
});

test("the build stamp ships whole", () => {
  const build = { worker: "loglane-api", version: "0e668ab5-cd40", deployedAt: "2026-12-10T05:10:54Z", commit: "c3589ec" };
  expect(analyticsRecord({ ...event(), data: { build, dashboard: { id: "dsh_19b0c4e5a1f2h8t2" } } }).data).toEqual({
    build: { worker: "loglane-api", version: "0e668ab5-cd40", deployedAt: "2026-12-10T05:10:54Z", commit: "c3589ec" },
    dashboard: { id: "dsh_19b0c4e5a1f2h8t2" },
  });
});

test("a resource id that is not a Loglane id is dropped, not masked", () => {
  expect(analyticsRecord({ ...event(), resource: { type: "dataset", id: "billing" } }).resource).toEqual({ type: "dataset" });
  expect(analyticsRecord({ ...event(), resource: { type: "cli_command", id: "markers create" } }).resource).toEqual({ type: "cli_command", id: "markers create" });
});

test("the audit record keeps the whole event", () => {
  const record = auditRecord({ ...event(), id: "evt_1", timestamp: 5 });
  expect(record.timestamp).toBe(5);
  expect(record.message).toBe("ada@example.com dashboard.created");
  expect(record.level).toBe("info");
  expect((record.context as { clientIp: string }).clientIp).toBe("203.0.113.9");
  expect(auditRecord(event({ type: "user.login_failed" })).level).toBe("warn");
});

function message(body: BaseInternalEvent) {
  const state = { acked: false, retried: false };
  return {
    state,
    message: {
      id: body.resource.id,
      body,
      attempts: 1,
      timestamp: new Date(),
      ack: () => (state.acked = true),
      retry: () => (state.retried = true),
    } as unknown as Message<BaseInternalEvent>,
  };
}

test("the consumer audits per workspace, ships once, and retries only a failed workspace", async () => {
  const a = message(event({ workspaceId: "ws_a" }));
  const b = message(event({ workspaceId: "ws_b" }));
  const none = message(event({ workspaceId: "", type: "user.login_failed" }));
  const audited: string[] = [];
  const shipped: unknown[] = [];
  const result = await consumeInternalEvents([a.message, b.message, none.message], {
    audit: async (workspaceId) => {
      if (workspaceId === "ws_b") throw new Error("lake down");
      audited.push(workspaceId);
    },
    ship: async (records) => void shipped.push(...records),
  });
  expect(audited).toEqual(["ws_a"]);
  expect(result).toEqual({ audited: 1, shipped: 2, retried: 1 });
  expect(shipped).toHaveLength(2);
  expect(a.state.acked && none.state.acked).toBe(true);
  expect(b.state.retried).toBe(true);
  expect(b.state.acked).toBe(false);
});

test("the audit trail docs list every event type", async () => {
  const { internalEventTypeNames } = await import("./index");
  const docs = await Bun.file(new URL("../../../apps/docs/docs/concepts/audit-trail.mdx", import.meta.url)).text();
  const missing = internalEventTypeNames.filter((type) => !docs.includes(`\`${type}\``));
  expect(missing).toEqual([]);
});

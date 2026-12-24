import { expect, test } from "bun:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { flagName, optionType, type Command } from "../command";
import { ExitCode } from "../errors";
import { main } from "../main";
import { type Call, fakeDeps } from "../test/fakes";
import { alertCommands } from "./alerts";
import { datasetCommands } from "./datasets";
import { libraryCommands } from "./library";
import { markerCommands } from "./markers";
import { operateCommands } from "./operate";
import { spanTree, telemetryCommands } from "./telemetry";

// The commands against an API that answers every route with records of the right shape and any values in them.

const COMMANDS = [...alertCommands, ...datasetCommands, ...libraryCommands, ...markerCommands, ...operateCommands, ...telemetryCommands];
const URL_ORIGIN = "https://loglane.example.com";
const NOW = 1_765_000_000_000;

// What a missing value prints as. A name may hold these words too, so none is drawn.
const JUNK = /undefined|NaN|\[object |Invalid Date/;
const text = gs.text({ maxSize: 30 }).filter((value) => !JUNK.test(value));
const id = gs.fromRegex("[a-z]{3}_[A-Za-z0-9]{1,12}", { fullmatch: true });
const maybe = <T>(generator: gs.PrintableGenerator<T>) => gs.oneOf<T | null>(generator, gs.just(null));
const time = gs.integers({ minValue: 1_600_000_000_000, maxValue: 1_900_000_000_000 });
const count = gs.integers({ minValue: 0, maxValue: 1_000_000 });
const amount = gs.floats({ minValue: 0, maxValue: 1e9 });
const version = gs.integers({ minValue: 1, maxValue: 1000 });
const list = <T>(generator: gs.PrintableGenerator<T>) => gs.arrays(generator, { maxSize: 3 });
const explorerQuery = gs.record({ view: gs.just("calculations"), calculations: gs.just([{ operator: "count" }]), filters: gs.just([]), groupBys: gs.just([]) });

const rule = gs.record({
  id,
  name: text,
  status: gs.sampledFrom(["ok", "firing"]),
  severity: gs.sampledFrom(["warning", "critical"]),
  comparator: gs.just("gt"),
  threshold: amount,
  windowMinutes: count,
  openIncidents: count,
  lastEvaluatedAt: maybe(time),
  version,
});
const incident = gs.record({
  id,
  title: text,
  status: gs.sampledFrom(["open", "resolved"]),
  severity: gs.just("critical"),
  groupLabel: maybe(text),
  openedAt: time,
  resolvedAt: maybe(time),
  acknowledgedAt: maybe(time),
  lastValue: maybe(amount),
});
const destination = gs.record({
  id,
  name: text,
  type: gs.sampledFrom(["slack", "email"]),
  enabled: gs.booleans(),
  config: gs.oneOf<object>(gs.record({ urlHost: text }), gs.record({ to: list(text) })),
  lastDeliveryAt: maybe(time),
  lastDeliveryError: maybe(text),
  version,
});
const heartbeat = gs.record({
  id,
  name: text,
  status: gs.sampledFrom(["up", "down", "pending"]),
  enabled: gs.booleans(),
  intervalSeconds: count,
  graceSeconds: count,
  lastPingAt: maybe(time),
  pingUrl: gs.just(`${URL_ORIGIN}/ping/llh_1`),
  version,
});
const savedQuery = gs.record({ id, name: text, description: maybe(text), query: explorerQuery, createdAt: time, updatedAt: time, version });
const widget = gs.record({ id: gs.just("wdg_1"), title: text, type: gs.just("timeseries"), width: gs.just(6), query: explorerQuery });
const dashboard = gs.record({ id, name: text, description: maybe(text), widgets: list(widget), defaultRange: gs.just(null), createdAt: time, updatedAt: time, version });
const share = gs.record({ id, widgetId: maybe(id), path: gs.just("/d/lls_1"), tokenHint: gs.just("ab12"), expiresAt: maybe(time), lastViewedAt: maybe(time) });
const issue = gs.record({ id, status: gs.just("open"), exceptionType: text, message: text, service: maybe(text), count, lastSeenAt: time, firstSeenAt: time, version });
const stats = {
  requests: count,
  errors: count,
  errorRate: gs.floats({ minValue: 0, maxValue: 1 }),
  perMinute: amount,
  p50: maybe(amount),
  p90: maybe(amount),
  p99: maybe(amount),
  avg: maybe(amount),
};
const service = gs.record({ service: text, lastSeenAt: maybe(time), series: gs.just([]), ...stats });
const breakdown = gs.record({ groups: gs.record({ "http.route": maybe(text) }), ...stats });
const edge = gs.record({ source: text, target: text, callCount: count, errorRate: stats.errorRate, perMinute: amount, avgDurationMs: maybe(amount) });
const metric = gs.record({ name: text, type: gs.just("counter"), unit: maybe(text), points: count, lastSeenAt: maybe(time), services: list(text) });
const token = gs.record({ id, name: text, hint: gs.just("ab12"), createdAt: time, lastUsedAt: maybe(time) });
const aggregate = gs.record({ value: amount, count, groups: gs.composite((tc) => [{ key: "$metadata.service", value: tc.draw(text) }]) });
const calculations = gs.composite((tc) => [{ alias: "COUNT", calculation: "count", aggregates: tc.draw(list(aggregate)) }]);
const spanId = gs.sampledFrom(["a", "b", "c", "d"]);
const event = gs.record({
  timestamp: time,
  dataset: text,
  source: gs.just({}),
  $metadata: gs.record({
    type: gs.sampledFrom(["span", "log"]),
    service: maybe(text),
    level: maybe(text),
    message: maybe(text),
    spanName: text,
    spanId,
    parentSpanId: maybe(spanId),
    duration: amount,
  }),
});
const events = gs.arrays(event, { minSize: 1, maxSize: 5 });
const trace = gs.record({ traceId: id, traceStartMs: time, rootSpanName: maybe(text), service: list(text), spans: count, errors: list(text), traceDurationMs: amount });
// A query's answer, by the view that was asked for.
const VIEWS: Record<string, gs.PrintableGenerator<object>> = {
  events: gs.record({ events: gs.record({ events, count, hasMore: gs.booleans() }), statistics: gs.record({ elapsed: amount, engine: gs.just("basin") }) }),
  calculations: gs.record({ calculations }),
  traces: gs.record({ traces: list(trace) }),
  invocations: gs.record({ invocations: gs.record({ "req-1": events }) }),
  patterns: gs.record({ patterns: list(gs.record({ pattern: text, service: text, count })) }),
};
const datasetRule = gs.record({
  id: gs.just("rul_1"),
  name: text,
  enabled: gs.booleans(),
  action: gs.sampledFrom(["drop", "sample"]),
  rate: gs.just(10),
  when: list(gs.record({ field: gs.just("attribute"), key: text, operation: gs.just("is"), value: text })),
});
const dataset = gs.record({
  slug: id,
  description: maybe(text),
  enabled: gs.booleans(),
  scrub: gs.booleans(),
  scrubDetectors: gs.just(["jwt"]),
  rules: gs.arrays(datasetRule, { minSize: 1, maxSize: 3 }),
  generated: gs.booleans(),
  createdAt: time,
  updatedAt: time,
  version,
});
const marker = gs.record({
  id,
  name: text,
  type: maybe(text),
  service: maybe(text),
  environment: maybe(text),
  status: maybe(text),
  startTime: time,
  endTime: maybe(time),
  createdBy: text,
  version,
});

// The rows a list command shows, by the field of the response that holds them.
const LISTS: Record<string, { path: string; field: string; row: gs.PrintableGenerator<object> }> = {
  "alerts rules list": { path: "alerts/ws_acme/rules", field: "rules", row: rule },
  "alerts incidents list": { path: "alerts/ws_acme/incidents", field: "incidents", row: incident },
  "alerts destinations list": { path: "alerts/ws_acme/destinations", field: "destinations", row: destination },
  "alerts heartbeats list": { path: "alerts/ws_acme/heartbeats", field: "heartbeats", row: heartbeat },
  "queries list": { path: "queries/ws_acme", field: "queries", row: savedQuery },
  "dashboards list": { path: "dashboards/ws_acme", field: "dashboards", row: dashboard },
  "issues list": { path: "issues/ws_acme", field: "issues", row: issue },
  "services list": { path: "services/ws_acme", field: "services", row: service },
  "services breakdown": { path: "services/ws_acme/breakdown", field: "rows", row: breakdown },
  "service-map": { path: "service-map/ws_acme", field: "edges", row: edge },
  "metrics list": { path: "metrics/ws_acme", field: "metrics", row: metric },
  "datasets list": { path: "datasets/ws_acme", field: "datasets", row: dataset },
  "markers list": { path: "markers/ws_acme", field: "markers", row: marker },
  "tokens list": { path: "telemetry-tokens/ws_acme", field: "tokens", row: token },
};

const ITEMS: Array<[RegExp, gs.PrintableGenerator<object>]> = [
  [/^alerts\/ws_acme\/rules/, rule],
  [
    /^alerts\/ws_acme\/incidents\/[^/]+$/,
    gs.record({ incident, events: list(gs.record({ at: time, kind: text, actor: maybe(text), ok: maybe(gs.booleans()), detail: maybe(text) })) }),
  ],
  [/^alerts\/ws_acme\/incidents/, incident],
  [
    /^alerts\/ws_acme\/destinations\/[^/]+\/test$/,
    gs.record({ ok: gs.just(true), status: maybe(gs.just(200)), error: gs.just(null), attempts: gs.integers({ minValue: 1, maxValue: 3 }) }),
  ],
  [/^alerts\/ws_acme\/destinations/, destination],
  [/^alerts\/ws_acme\/heartbeats/, heartbeat],
  [/^queries\/ws_acme/, savedQuery],
  [/^dashboards\/ws_acme\/[^/]+\/shares/, share],
  [/^dashboards\/ws_acme/, dashboard],
  [/^issues\/ws_acme/, issue],
  [/^metrics\/ws_acme\/series/, gs.record({ calculations, truncated: gs.booleans() })],
  [/^telemetry\/ws_acme\/keys/, list(gs.record({ key: text, type: gs.just("string"), lastSeenAt: time }))],
  [/^telemetry\/ws_acme\/values/, list(gs.record({ value: text, dataset: text, count }))],
  [/^datasets\/ws_acme\/[^/]+\/test$/, gs.record({ stored: gs.booleans(), event: gs.record({ message: text }) })],
  [/^datasets\/ws_acme/, dataset],
  [/^markers\/ws_acme/, gs.record({ marker })],
];

/** An API that answers with drawn records, and keeps the requests it was sent. */
function anyApi(tc: hegel.TestCase) {
  const calls: Call[] = [];
  const answers: unknown[] = [];
  let stopped: unknown;
  const answer = (call: Call): unknown => {
    const path = call.path.replace("/api/v1/", "");
    if (path === "workspaces") return { workspaces: [{ id: "ws_acme", slug: "acme", name: "Acme" }] };
    if (path === "alerts/ws_acme/destinations" && call.method === "POST") return { destination: tc.draw(destination), signingSecret: tc.draw(maybe(gs.just("whsec_1"))) };
    if (path === "telemetry-tokens/ws_acme" && call.method === "POST") return { token: tc.draw(token), secret: "llt_1" };
    if (call.method === "GET") {
      if (/^dashboards\/ws_acme\/[^/]+\/shares$/.test(path)) return { shares: tc.draw(list(share)) };
      // One dashboard for the examples that name a widget: it always has one.
      if (/^dashboards\/ws_acme\/[^/]+$/.test(path)) return { ...tc.draw(dashboard), widgets: [tc.draw(widget)] };
      const found = Object.values(LISTS).find((entry) => entry.path === path);
      if (found)
        return {
          [found.field]: call.url.includes("service=") && found.field === "services" ? [tc.draw(found.row)] : tc.draw(list(found.row)),
          nodes: [],
          nextCursor: tc.draw(maybe(id)),
        };
    }
    if (path === "telemetry/ws_acme/query") return tc.draw(VIEWS[(call.body as { view: string }).view] as gs.PrintableGenerator<object>);
    return tc.draw(ITEMS.find(([pattern]) => pattern.test(path))?.[1] ?? gs.just({ status: "ok" }));
  };
  const fetch = async (input: string, init?: RequestInit) => {
    const call: Call = { method: init?.method ?? "GET", url: input, path: new URL(input).pathname, headers: {}, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    try {
      answers.push(JSON.parse(JSON.stringify(answer(call))));
    } catch (error) {
      // Hegel ends a test case by throwing from a draw. The client would report that as a network error.
      stopped = error;
      throw error;
    }
    return new Response(JSON.stringify(answers.at(-1)), { headers: { "content-type": "application/json" } });
  };
  const check = () => {
    if (stopped) throw stopped;
  };
  return { fetch, calls, answers, check };
}

async function run(tc: hegel.TestCase, argv: string[], overrides: Parameters<typeof fakeDeps>[0] = {}) {
  const api = anyApi(tc);
  const deps = fakeDeps({ fetch: api.fetch, env: { LOGLANE_URL: URL_ORIGIN, LOGLANE_API_KEY: "llk_1" }, now: () => NOW, stdoutTTY: true, ...overrides });
  const code = await main(argv, deps);
  api.check();
  return { code, out: deps.out(), err: deps.err(), ...api, sent: api.calls.filter((call) => call.path !== "/api/v1/workspaces") };
}

// The arguments of the last loglane command in a shell line. Quotes group words, and nothing is expanded.
function argvOf(line: string): string[] | undefined {
  const words = [...line.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)].map(([word]) => word);
  const start = words.lastIndexOf("loglane");
  if (start < 0) return undefined;
  const end = words.findIndex((word, i) => i > start && ["|", ">", "&&"].includes(word));
  return words.slice(start + 1, end < 0 ? undefined : end).map((word) => word.replace(/"([^"]*)"|'([^']*)'/g, "$1$2").replace("_…", "_1"));
}
const FILES: Record<string, object> = {
  "rule.json": { name: "Slow", comparator: "gt", threshold: 1, windowMinutes: 5, query: { view: "calculations", calculations: [{ operator: "count" }] } },
  "rules.json": [],
  "draft.json": { enabled: true },
  "event.json": { message: "ok" },
  "api.json": { description: "API" },
  "web.json": { description: "Web", scrub: true },
  "query.json": { view: "calculations", calculations: [{ operator: "count" }] },
  "dashboard.json": { name: "API", widgets: [{ id: "wdg_1", title: "Requests" }] },
};
const readFile = (path: string) => JSON.stringify(FILES[path]);
const EXAMPLES = COMMANDS.flatMap((command) => command.examples ?? []).flatMap((line) => {
  const argv = argvOf(line);
  return argv ? [{ line, argv }] : [];
});

const CONTROL = /(?![\n\t])\p{Cc}/u;

test("every example in the help runs, whatever the API's records hold", async () => {
  for (const { line, argv } of EXAMPLES) {
    await hegel.testAsync(
      async (tc) => {
        const { code, out, err } = await run(tc, argv, {
          readFile,
          readStdin: async () => JSON.stringify({ ...FILES["dashboard.json"], ...FILES["query.json"], rules: [] }),
          env: { LOGLANE_URL: URL_ORIGIN, LOGLANE_API_KEY: "llk_1", NO_COLOR: "1" },
        });
        expect(code, `${line}\n${err}`).toBe(0);
        expect(`${out}${err}`, line).not.toMatch(JUNK);
        // A name from the API can't move the cursor, recolor the terminal or write its title.
        expect(`${out}${err}`, line).not.toMatch(CONTROL);
      },
      { testCases: 15 },
    );
  }
});

test("a list prints one line for each record, and --json prints the answer untouched", () =>
  hegel.testAsync(async (tc) => {
    const [name, { field }] = tc.draw(gs.sampledFrom(Object.entries(LISTS)), "command");
    const argv = name === "services breakdown" ? [...name.split(" "), "api"] : name.split(" ");
    const shown = await run(tc, argv);
    const rows = (shown.answers.at(-1) as Record<string, unknown[]>)[field] as unknown[];
    expect(shown.code).toBe(0);
    expect(shown.out.split("\n").length - 1).toBe(rows.length ? rows.length + 1 : 0);

    const raw = await run(tc, [...argv, "--json"]);
    expect(JSON.parse(raw.out)).toEqual(raw.answers.at(-1) as object);
  }));

test("any flags either run or are refused with a usage error before anything is changed", () =>
  hegel.testAsync(
    async (tc) => {
      const command = tc.draw(gs.sampledFrom(COMMANDS.filter((entry) => entry.auth === "api" && entry.name !== "api")), "command") as Command;
      const value = gs.oneOf(text, gs.sampledFrom(["count", "gt", "email", "5m", "10s", "slack", "0.5", "calculations", "a = b", "wdg_1", "4", "increase"]));
      const argv = [...command.name.split(" ")];
      for (const option of tc.draw(gs.arrays(gs.sampledFrom(command.options ?? [{ flag: "--json", description: "" }]), { maxSize: 6 }), "options")) {
        const flag = `--${flagName(option.flag)}`;
        argv.push(optionType(option) === "boolean" ? flag : `${flag}=${tc.draw(value, flag)}`);
      }
      argv.push("--", ...(command.positional ?? []).map(({ name }) => tc.draw(gs.oneOf(id, text), name)));
      const { code, err, sent } = await run(tc, argv, { readFile });
      expect([ExitCode.SUCCESS, ExitCode.USAGE], err).toContain(code);
      if (code === ExitCode.USAGE) expect(sent.filter((call) => call.method !== "GET")).toEqual([]);
    },
    { testCases: 400 },
  ));

test("a rule's flags reach the API as given, and a change carries the version that was read", () =>
  hegel.testAsync(async (tc) => {
    const name = tc.draw(gs.fromRegex("[A-Za-z][A-Za-z0-9 ]{0,20}", { fullmatch: true }), "name");
    const threshold = tc.draw(gs.integers({ minValue: -1_000_000, maxValue: 1_000_000 }), "threshold");
    const window = tc.draw(gs.integers({ minValue: 1, maxValue: 1440 }), "window");
    const [symbol, comparator] = tc.draw(gs.sampledFrom(Object.entries({ ">": "gt", ">=": "gte", "<": "lt", "<=": "lte", "=": "eq", "!=": "neq", gt: "gt" })), "comparator");
    const destinations = tc.draw(gs.arrays(id, { maxSize: 3 }), "destinations");
    const flags = [
      "--name",
      name,
      "--threshold",
      String(threshold),
      "--window",
      `${window}m`,
      "--comparator",
      symbol,
      ...destinations.flatMap((entry) => ["--destination", entry]),
    ];
    const expected = { name, threshold, comparator, windowMinutes: window, ...(destinations.length ? { destinationIds: destinations } : {}) };

    const created = await run(tc, ["alerts", "rules", "create", ...flags, "--calc", "count"]);
    expect(created.sent.map((call) => call.method)).toEqual(["POST"]);
    expect(created.sent[0]?.body).toMatchObject(expected);

    const updated = await run(tc, ["alerts", "rules", "update", "alr_1", ...flags]);
    expect(updated.sent.map((call) => call.method)).toEqual(["GET", "PATCH"]);
    expect(updated.sent[1]?.body).toEqual({ ...expected, version: (updated.answers.at(-2) as { version: number }).version });
  }));

test("a duration is never sent as zero, which would turn a reminder off", () =>
  hegel.testAsync(async (tc) => {
    const seconds = tc.draw(gs.integers({ minValue: 1, maxValue: 7200 }), "seconds");
    const { code, sent } = await run(tc, ["alerts", "rules", "update", "alr_1", "--renotify", `${seconds}s`]);
    const body = sent.at(-1)?.body as { renotifyMinutes?: number } | undefined;
    if (code === 0) expect(body?.renotifyMinutes).toBeGreaterThan(0);
    else expect(seconds).toBeLessThan(60);
  }));

test("an id is one segment of the path, whatever it holds", () =>
  hegel.testAsync(async (tc) => {
    const raw = tc.draw(
      text.filter((entry) => entry !== ""),
      "id",
    );
    const { code, calls } = await run(tc, ["queries", "get", "--", raw]);
    tc.assume(code === 0);
    expect(calls.at(-1)?.path.split("/")).toHaveLength(6);
  }));

test("a query parameter needs a name and a value, and arrives as given", () =>
  hegel.testAsync(async (tc) => {
    const key = tc.draw(gs.fromRegex("[a-z]{1,10}", { fullmatch: true }), "key");
    const value = tc.draw(gs.fromRegex("[a-z0-9=& ]{1,10}", { fullmatch: true }), "value");
    const given = await run(tc, ["api", "get", "/v1/issues/{workspaceId}", "--query", `${key}=${value}`]);
    expect(given.calls.at(-1)?.path).toBe("/api/v1/issues/ws_acme");
    expect(new URL(given.calls.at(-1)?.url as string).searchParams.get(key)).toBe(value);
    expect((await run(tc, ["api", "GET", "/api/v1/workspaces", "--query", key])).code).toBe(ExitCode.USAGE);
  }));

test("a quantile is a number from 0 to 1, or a usage error", () =>
  hegel.testAsync(async (tc) => {
    const value = tc.draw(gs.oneOf(gs.floats({ minValue: -2, maxValue: 2 }).map(String), gs.fromRegex("[a-z0-9.%]{1,6}", { fullmatch: true })), "value");
    const { code, sent } = await run(tc, ["metrics", "series", "http.server.duration", "--mode", "percentile", `--quantile=${value}`]);
    if (code === 0) expect(sent[0]?.body).toMatchObject({ quantiles: [Number(value)] });
    expect(code).toBe(Number(value) >= 0 && Number(value) <= 1 ? 0 : ExitCode.USAGE);
  }));

test("a trace's tree holds every span and log once, and a child sits right under its parent", () =>
  hegel.test((tc) => {
    const spans = tc.draw(gs.arrays(event, { maxSize: 8 }), "spans") as unknown as Parameters<typeof spanTree>[0];
    const tree = spanTree(spans);
    expect(tree).toHaveLength(spans.length);
    expect(new Set(tree.map((row) => row.span))).toEqual(new Set(spans));
    for (const [i, { depth }] of tree.entries()) expect(depth).toBeLessThanOrEqual((tree[i - 1]?.depth ?? -1) + 1);
  }));

test("traces get indents a child under its parent", async () => {
  const span = (spanId: string, parentSpanId?: string) => ({
    timestamp: NOW,
    dataset: "web",
    source: {},
    $metadata: { type: "span", spanId, parentSpanId, spanName: `span-${spanId}`, duration: 1 },
  });
  const body = { events: { events: [span("a"), span("b", "a"), span("c", "b")], count: 3, hasMore: false } };
  const deps = fakeDeps({
    fetch: async () => new Response(JSON.stringify(body)),
    env: { LOGLANE_URL: URL_ORIGIN, LOGLANE_API_KEY: "llk_1", LOGLANE_WORKSPACE: "ws_acme" },
    stdoutTTY: true,
  });
  expect(await main(["traces", "get", "t1", "--no-color"], deps)).toBe(0);
  const columns = deps
    .out()
    .split("\n")
    .slice(1, 4)
    .map((line) => line.indexOf("span-"));
  expect(columns.map((at) => at - (columns[0] as number))).toEqual([0, 2, 4]);
});

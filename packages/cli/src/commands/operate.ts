import { type Args, list, num, oneOf, positional, str } from "../args";
import { enc } from "../client";
import type { Command } from "../command";
import type { Context } from "../context";
import { CLIError, ExitCode } from "../errors";
import { formatDuration } from "../output";
import { apiFilters, parseFilter } from "../query";
import { parseDuration, rangeFromFlags, windowOf } from "../time";
import { confirm, parseJson, patchVersioned, printQueryResult, type QueryResult, readJsonSource, TIME_OPTIONS, timeFlags, YES_OPTION } from "./helpers";

// ---------- issues ----------

type Issue = Record<string, unknown> & {
  id: string;
  status: string;
  exceptionType: string;
  message: string;
  service: string | null;
  count: number;
  lastSeenAt: number;
  firstSeenAt: number;
  version: number;
};
const issuePath = (ctx: Context, args: Args) => ctx.wsPath("issues", positional(args, 0, "id"));

function setIssueStatus(status: "open" | "resolved" | "ignored", verb: string): Command {
  return {
    name: `issues ${verb}`,
    auth: "api",
    description: { resolve: "Mark an issue resolved (it reopens if it happens again)", ignore: "Ignore an issue", reopen: "Reopen a resolved or ignored issue" }[verb] ?? verb,
    positional: [{ name: "id", description: "Issue id" }],
    examples: [`loglane issues ${verb} iss_…`],
    async execute(ctx, args) {
      const issue = await patchVersioned<Issue>(ctx.client(), await issuePath(ctx, args), { status });
      ctx.done(issue, `${issue.exceptionType}: ${status}`);
    },
  };
}

const issues: Command[] = [
  {
    name: "issues list",
    auth: "api",
    description: "List grouped exceptions, most recently seen first",
    options: [
      { flag: "--status <s>", description: "open | resolved | ignored" },
      { flag: "--service <name>", description: "Only this service" },
      { flag: "--dataset <slug>", description: "Only this dataset" },
      { flag: "--search <text>", description: "Match the message or exception type" },
      { flag: "--sort <by>", description: "last_seen | count (default last_seen)" },
      { flag: "--limit <n>", description: "Max issues (max 100)", type: "number" },
      { flag: "--cursor <c>", description: "Next page, from a previous --json response" },
    ],
    examples: ["loglane issues list --status open", "loglane issues list --service api --sort count", "loglane issues list --search TypeError --json"],
    async execute(ctx, args) {
      const query = {
        status: oneOf(str(args, "status"), ["open", "resolved", "ignored"] as const, "--status"),
        service: str(args, "service"),
        dataset: str(args, "dataset"),
        q: str(args, "search"),
        sort: oneOf(str(args, "sort"), ["last_seen", "count"] as const, "--sort"),
        limit: num(args, "limit"),
        cursor: str(args, "cursor"),
      };
      const data = await ctx.client().get<{ issues: Issue[]; nextCursor: string | null }>(await ctx.wsPath("issues"), query);
      ctx.table(
        data,
        data.issues,
        [
          { header: "ID", value: (i) => i.id },
          { header: "Status", value: (i) => i.status },
          { header: "Count", value: (i) => i.count, align: "right" },
          { header: "Service", value: (i) => i.service, max: 20 },
          { header: "Exception", value: (i) => i.exceptionType, max: 30 },
          { header: "Message", value: (i) => i.message, max: 60 },
          { header: "Last seen", key: "lastSeenAt", value: (i) => i.lastSeenAt },
        ],
        "No issues match.",
      );
      if (!ctx.json && data.nextCursor) ctx.note(ctx.s.dim(`More: loglane issues list --cursor ${data.nextCursor}`));
    },
  },
  {
    name: "issues get",
    auth: "api",
    description: "Show an issue with its stack trace",
    positional: [{ name: "id", description: "Issue id" }],
    examples: ["loglane issues get iss_…"],
    async execute(ctx, args) {
      const issue = await ctx.client().get<Issue>(await issuePath(ctx, args));
      ctx.show(issue, { ...issue, url: await ctx.appUrl(`/issues/${issue.id}`) });
    },
  },
  setIssueStatus("resolved", "resolve"),
  setIssueStatus("ignored", "ignore"),
  setIssueStatus("open", "reopen"),
];

// ---------- services, service map, metrics ----------

function windowQuery(ctx: Context, args: Args): { from?: number; to?: number; last?: number } {
  const range = rangeFromFlags(timeFlags(args), ctx.now());
  return range.kind === "relative" ? { last: range.ms } : { from: range.from, to: range.to };
}
const datasetsQuery = (args: Args) => (list(args, "dataset").length ? list(args, "dataset").join(",") : undefined);
const DATASET_OPTION = { flag: "--dataset <slug>", description: "Dataset (repeatable)", type: "array" as const };

function quantile(value: string): number {
  const number = Number(value);
  if (value.trim() === "" || !(number >= 0 && number <= 1)) throw new CLIError(`Invalid --quantile: "${value}"`, ExitCode.USAGE, "Use a number from 0 to 1, e.g. 0.99");
  return number;
}

type Stats = { requests: number; errors: number; errorRate: number; perMinute: number; p50: number | null; p90: number | null; p99: number | null; avg: number | null };
type ServiceSummary = Stats & { service: string; lastSeenAt: number | null; series: unknown[] };
type BreakdownRow = Stats & { groups: Record<string, string | null> };
type MapEdge = { source: string; target: string; callCount: number; errorRate: number; perMinute: number; avgDurationMs: number | null };
type MetricInfo = { name: string; type: string; unit: string | null; points: number; lastSeenAt: number | null; services: string[] };

const pct = (rate: number) => `${(rate * 100).toFixed(rate > 0 && rate < 0.001 ? 2 : 1)}%`;
const ms = (value: number | null) => (value === null ? "" : formatDuration(value));
const rateFigure = (value: number) => (value >= 10 ? Math.round(value) : Math.round(value * 100) / 100);

function statColumns<T extends Stats>() {
  return [
    { header: "Requests", value: (r: T) => r.requests, align: "right" as const },
    { header: "/min", value: (r: T) => rateFigure(r.perMinute), align: "right" as const },
    { header: "Errors", value: (r: T) => pct(r.errorRate), align: "right" as const },
    { header: "p50", value: (r: T) => ms(r.p50), align: "right" as const },
    { header: "p90", value: (r: T) => ms(r.p90), align: "right" as const },
    { header: "p99", value: (r: T) => ms(r.p99), align: "right" as const },
  ];
}

const services: Command[] = [
  {
    name: "services list",
    auth: "api",
    description: "List services with request rate, errors and latency",
    options: [...TIME_OPTIONS, DATASET_OPTION],
    examples: ["loglane services list --last 24h"],
    async execute(ctx, args) {
      const data = await ctx.client().get<{ services: ServiceSummary[] }>(await ctx.wsPath("services"), { ...windowQuery(ctx, args), datasets: datasetsQuery(args) });
      ctx.table(
        data,
        data.services,
        [{ header: "Service", value: (r) => r.service, max: 40 }, ...statColumns<ServiceSummary>(), { header: "Last seen", key: "lastSeenAt", value: (r) => r.lastSeenAt }],
        "No services seen in that window.",
      );
    },
  },
  {
    name: "services get",
    auth: "api",
    description: "Show one service's numbers and series",
    positional: [{ name: "service", description: "Service name" }],
    options: [...TIME_OPTIONS, DATASET_OPTION, { flag: "--bucket <duration>", description: "Series bucket width, e.g. 5m" }],
    examples: ["loglane services get api --last 6h"],
    async execute(ctx, args) {
      const bucket = str(args, "bucket");
      const data = await ctx.client().get<{ services: ServiceSummary[] }>(await ctx.wsPath("services"), {
        ...windowQuery(ctx, args),
        service: positional(args, 0, "service"),
        datasets: datasetsQuery(args),
        bucketMs: bucket ? parseDuration(bucket, "--bucket") : undefined,
      });
      if (ctx.json) return ctx.printJson(data);
      const summary = data.services[0];
      if (!summary)
        throw new CLIError(
          `No data for service ${positional(args, 0, "service")} in that window`,
          ExitCode.GENERAL,
          "Widen it with --last 24h, or list services with `loglane services list`",
        );
      // The series is long; the numbers are what a terminal wants (--json has it all).
      const { series, ...numbers } = summary;
      ctx.show(data, {
        ...numbers,
        errorRate: pct(summary.errorRate),
        p50: ms(summary.p50),
        p90: ms(summary.p90),
        p99: ms(summary.p99),
        avg: ms(summary.avg),
        seriesPoints: series.length,
      });
    },
  },
  {
    name: "services breakdown",
    auth: "api",
    description: "Break a service down by endpoints, operations or dependencies",
    positional: [{ name: "service", description: "Service name" }],
    options: [
      { flag: "--by <dimension>", description: "endpoints | operations | dependencies (default endpoints)" },
      { flag: "--limit <n>", description: "Max rows (max 200)", type: "number" },
      ...TIME_OPTIONS,
      DATASET_OPTION,
    ],
    examples: ["loglane services breakdown api --by endpoints", "loglane services breakdown checkout --by dependencies --last 24h"],
    async execute(ctx, args) {
      const by = oneOf(str(args, "by"), ["endpoints", "operations", "dependencies"] as const, "--by") ?? "endpoints";
      const data = await ctx.client().get<{ rows: BreakdownRow[] }>(await ctx.wsPath("services", "breakdown"), {
        ...windowQuery(ctx, args),
        service: positional(args, 0, "service"),
        by,
        limit: num(args, "limit"),
        datasets: datasetsQuery(args),
      });
      const groupKeys = [...new Set(data.rows.flatMap((row) => Object.keys(row.groups)))];
      ctx.table(
        data,
        data.rows,
        [...groupKeys.map((key) => ({ header: key, value: (r: BreakdownRow) => r.groups[key], max: 50 })), ...statColumns<BreakdownRow>()],
        "Nothing in that window.",
      );
    },
  },
  {
    name: "service-map",
    auth: "api",
    description: "The service map: which services call which (use --json for the full graph)",
    options: [...TIME_OPTIONS, DATASET_OPTION, { flag: "--limit <n>", description: "Spans to read (100 to the server's max)", type: "number" }],
    examples: ["loglane service-map --last 1h", "loglane service-map --json > map.json"],
    async execute(ctx, args) {
      const data = await ctx
        .client()
        .get<{ nodes: unknown[]; edges: MapEdge[] }>(await ctx.wsPath("service-map"), { ...windowQuery(ctx, args), limit: num(args, "limit"), datasets: datasetsQuery(args) });
      ctx.table(
        data,
        data.edges,
        [
          { header: "From", value: (e) => e.source, max: 40 },
          { header: "To", value: (e) => e.target, max: 40 },
          { header: "Calls", value: (e) => e.callCount, align: "right" },
          { header: "/min", value: (e) => rateFigure(e.perMinute), align: "right" },
          { header: "Errors", value: (e) => pct(e.errorRate), align: "right" },
          { header: "Avg", value: (e) => ms(e.avgDurationMs), align: "right" },
        ],
        "No calls between services in that window.",
      );
      if (!ctx.json) ctx.note(ctx.s.dim(`${data.nodes.length} nodes · ${data.edges.length} edges · --json for the full graph`));
    },
  },
  {
    name: "metrics list",
    auth: "api",
    description: "List metric names seen in a window",
    options: [...TIME_OPTIONS, DATASET_OPTION],
    examples: ["loglane metrics list --last 24h"],
    async execute(ctx, args) {
      const data = await ctx.client().get<{ metrics: MetricInfo[] }>(await ctx.wsPath("metrics"), { ...windowQuery(ctx, args), datasets: datasetsQuery(args) });
      ctx.table(
        data,
        data.metrics,
        [
          { header: "Metric", value: (m) => m.name, max: 60 },
          { header: "Type", value: (m) => m.type },
          { header: "Unit", value: (m) => m.unit },
          { header: "Points", value: (m) => m.points, align: "right" },
          { header: "Services", value: (m) => m.services, max: 30 },
          { header: "Last seen", key: "lastSeenAt", value: (m) => m.lastSeenAt },
        ],
        "No metrics in that window.",
      );
    },
  },
  {
    name: "metrics series",
    auth: "api",
    description: "Rate or increase of a counter, or percentiles of a histogram",
    positional: [{ name: "metric", description: "Metric name" }],
    options: [
      { flag: "--mode <mode>", description: "rate | increase | percentile (default rate)" },
      { flag: "--field <key>", description: "Value field, if not the default" },
      { flag: "--quantile <q>", description: "percentile: 0–1, repeatable (e.g. 0.5, 0.99)", type: "array" },
      { flag: "--group-by <key>", description: "Split by an attribute" },
      { flag: "--filter <expr>", description: '"key op value" (repeatable)', type: "array" },
      { flag: "--bucket <duration>", description: "Bucket width" },
      ...TIME_OPTIONS,
      DATASET_OPTION,
    ],
    examples: [
      "loglane metrics series http.server.requests --mode rate --group-by http.route",
      "loglane metrics series http.server.duration --mode percentile --quantile 0.5 --quantile 0.99",
    ],
    async execute(ctx, args) {
      const now = ctx.now();
      const bucket = str(args, "bucket");
      const groupBy = str(args, "groupBy");
      const filters = list(args, "filter").map(parseFilter);
      const body = {
        metric: positional(args, 0, "metric"),
        timeframe: windowOf(rangeFromFlags(timeFlags(args), now), now),
        mode: oneOf(str(args, "mode"), ["rate", "increase", "percentile"] as const, "--mode") ?? "rate",
        ...(str(args, "field") ? { field: str(args, "field") } : {}),
        ...(list(args, "quantile").length ? { quantiles: list(args, "quantile").map(quantile) } : {}),
        ...(bucket ? { bucketMs: parseDuration(bucket, "--bucket") } : {}),
        ...(groupBy ? { groupBy: { value: groupBy, type: "string" } } : {}),
        ...(filters.length ? { filters: apiFilters(filters) } : {}),
        ...(list(args, "dataset").length ? { datasets: list(args, "dataset") } : {}),
      };
      const data = await ctx.client().post<QueryResult & { truncated?: boolean }>(await ctx.wsPath("metrics", "series"), body);
      printQueryResult(ctx, data);
      if (!ctx.json && data.truncated) ctx.note(ctx.s.dim("Read the newest points only; narrow the window for exact figures."));
    },
  },
];

// ---------- ingest tokens ----------

type Token = { id: string; name: string; hint: string; createdAt: number; lastUsedAt: number | null };

// API keys are made and revoked in the web app (Settings → API keys): the API refuses API-key management to API keys,
// and the CLI only ever holds one.
const tokens: Command[] = [
  {
    name: "tokens list",
    auth: "api",
    description: "List the workspace's ingest tokens",
    examples: ["loglane tokens list"],
    async execute(ctx) {
      const data = await ctx.client().get<{ tokens: Token[] }>(await ctx.wsPath("telemetry-tokens"));
      ctx.table(
        data,
        data.tokens,
        [
          { header: "ID", value: (t) => t.id },
          { header: "Name", value: (t) => t.name, max: 40 },
          { header: "Secret", value: (t) => `…${t.hint}` },
          { header: "Created", key: "createdAt", value: (t) => t.createdAt },
          { header: "Last used", key: "lastUsedAt", value: (t) => t.lastUsedAt ?? "never" },
        ],
        "No ingest tokens.",
      );
    },
  },
  {
    name: "tokens create",
    auth: "api",
    description: "Create an ingest token; events sent with it land in this workspace. The secret is shown once",
    positional: [{ name: "name", description: "Name, e.g. the service that sends with it" }],
    examples: ["loglane tokens create web-frontend", "loglane tokens create api-prod --json | jq -r .secret"],
    async execute(ctx, args) {
      const created = await ctx.client().post<{ token: Token; secret: string }>(await ctx.wsPath("telemetry-tokens"), { name: positional(args, 0, "name") });
      ctx.done(created, `Created ingest token ${created.token.name} (${created.token.id})\n${created.secret}\nStore it now: it is not shown again.`);
    },
  },
  {
    name: "tokens rename",
    auth: "api",
    description: "Rename an ingest token",
    positional: [
      { name: "id", description: "Token id" },
      { name: "name", description: "New name" },
    ],
    examples: ["loglane tokens rename tok_… new-name"],
    async execute(ctx, args) {
      const id = positional(args, 0, "id");
      const result = await ctx.client().patch(await ctx.wsPath("telemetry-tokens", id), { name: positional(args, 1, "name") });
      ctx.done(result, `Renamed ${id}`);
    },
  },
  {
    name: "tokens revoke",
    auth: "api",
    description: "Revoke an ingest token; anything sending with it stops within a minute",
    positional: [{ name: "id", description: "Token id" }],
    options: [YES_OPTION],
    examples: ["loglane tokens revoke tok_… --yes"],
    async execute(ctx, args) {
      const id = positional(args, 0, "id");
      await confirm(ctx, args, `Revoke ingest token ${id}?`);
      const result = await ctx.client().delete(await ctx.wsPath("telemetry-tokens", id));
      ctx.done(result, `Revoked ${id}`);
    },
  },
];

// ---------- settings, health, raw API ----------

const misc: Command[] = [
  {
    name: "settings get",
    auth: "api",
    description: "Show the workspace's settings: endpoints, your position and scopes, retention, counts",
    examples: ["loglane settings get", "loglane settings get --json | jq -r .endpoints.events"],
    async execute(ctx) {
      ctx.show(await ctx.client().get(await ctx.wsPath("settings")));
    },
  },
  {
    name: "health",
    description: "Check that the deployment answers (no key needed)",
    examples: ["loglane health --url https://loglane.example.com"],
    async execute(ctx) {
      const started = ctx.now();
      const result = await ctx.clientFor(ctx.requireUrl()).request<Record<string, unknown>>({ path: "/api/health", noAuth: true });
      ctx.done({ ...result, url: ctx.requireUrl() }, `${ctx.requireUrl()}: ${String(result?.status ?? "ok")} (${formatDuration(ctx.now() - started)})`);
    },
  },
  {
    name: "api",
    auth: "api",
    description: "Call any API route with your key and print the JSON",
    usage: "loglane api <method> <path> [--data <json> | --file <path|->]",
    positional: [
      { name: "method", description: "GET, POST, PATCH, PUT or DELETE" },
      { name: "path", description: "Route under the origin, e.g. /api/v1/queries/{workspaceId}; {workspaceId} is filled in" },
    ],
    options: [
      { flag: "--data <json>", description: "Request body as inline JSON" },
      { flag: "--file <path|->", description: "Request body from a file or stdin" },
      { flag: "--query <k=v>", description: "Query parameter (repeatable)", type: "array" },
    ],
    examples: [
      "loglane api GET /api/v1/settings/{workspaceId}",
      "loglane api GET /api/v1/issues/{workspaceId} --query status=open --query limit=5",
      `loglane api POST /api/v1/telemetry/{workspaceId}/keys --data '{"timeframe":{"from":0,"to":1}}'`,
      "loglane api GET /api/v1/workspaces",
    ],
    async execute(ctx, args) {
      const method = positional(args, 0, "method").toUpperCase();
      if (!["GET", "POST", "PATCH", "PUT", "DELETE"].includes(method)) throw new CLIError(`Invalid method: ${method}`, ExitCode.USAGE);
      let path = positional(args, 1, "path");
      if (!path.startsWith("/")) path = `/${path}`;
      if (!path.startsWith("/api/")) path = `/api${path.startsWith("/v1/") ? "" : "/v1"}${path}`;
      // The resolved workspace id stands in for {workspaceId} (or :workspaceId), as in the API reference.
      if (/\{workspaceId\}|:workspaceId\b/.test(path)) path = path.replace(/\{workspaceId\}|:workspaceId\b/g, enc((await ctx.workspace()).id));
      const data = str(args, "data");
      const file = str(args, "file");
      const body = data ? parseJson(data, "--data") : file ? await readJsonSource(ctx, file) : undefined;
      const query = Object.fromEntries(
        list(args, "query").map((pair) => {
          const at = pair.indexOf("=");
          if (at < 1) throw new CLIError(`Invalid --query: "${pair}"`, ExitCode.USAGE, "Write it as name=value, e.g. --query status=open");
          return [pair.slice(0, at), pair.slice(at + 1)];
        }),
      );
      ctx.printJson(await ctx.client().request({ method: method as "GET", path, query, body }));
    },
  },
];

export const operateCommands: Command[] = [...issues, ...services, ...tokens, ...misc];

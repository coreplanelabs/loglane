import { type Args, list, num, oneOf, positional, str, toggle } from "../args";
import type { Command } from "../command";
import type { Context } from "../context";
import { CLIError, ExitCode } from "../errors";
import { pick, plain } from "../output";
import { explorerQueryFromFlags, hasQueryFlags, sanitizeExplorerQuery } from "../query";
import { parseDuration } from "../time";
import { CALC_OPTIONS, confirm, defined, FILTER_OPTIONS, patchVersioned, queryFlags, readJsonObject, YES_OPTION } from "./helpers";

const SEVERITIES = ["warning", "critical"] as const;
const COMPARATORS = ["gt", "gte", "lt", "lte", "eq", "neq"] as const;
const NO_DATA = ["skip", "zero", "alert"] as const;
const DESTINATION_TYPES = ["webhook", "slack", "discord", "email"] as const;
const COMPARATOR_SYMBOLS: Record<string, (typeof COMPARATORS)[number]> = { ">": "gt", ">=": "gte", "<": "lt", "<=": "lte", "=": "eq", "==": "eq", "!=": "neq" };

type Rule = Record<string, unknown> & {
  id: string;
  name: string;
  status: string;
  severity: string;
  comparator: string;
  threshold: number;
  windowMinutes: number;
  openIncidents: number;
  enabled: boolean;
  disabledAt: number | null;
};
type Incident = Record<string, unknown> & {
  id: string;
  title: string;
  status: string;
  severity: string;
  openedAt: number;
  resolvedAt: number | null;
  acknowledgedAt: number | null;
  lastValue: number | null;
};
type Destination = Record<string, unknown> & {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  disabledAt: number | null;
  config: { to?: string[]; urlHost?: string };
  lastDeliveryAt: number | null;
  lastDeliveryError: string | null;
};
type Heartbeat = Record<string, unknown> & {
  id: string;
  name: string;
  status: string;
  enabled: boolean;
  disabledAt: number | null;
  intervalSeconds: number;
  graceSeconds: number;
  lastPingAt: number | null;
  pingUrl: string;
};

// A duration in whole units, or a bare number of them. One too short to be a unit is refused: rounded to 0 it would mean "off".
function inUnits(value: string | undefined, flag: string, unitMs: number, unit: string): number | undefined {
  if (value === undefined) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const units = Math.round(parseDuration(value, flag) / unitMs);
  if (units === 0) throw new CLIError(`${flag} is too short: "${value}"`, ExitCode.USAGE, `Use at least 1${unit}`);
  return units;
}
const minutes = (value: string | undefined, flag: string) => inUnits(value, flag, 60_000, "m");
const seconds = (value: string | undefined, flag: string) => inUnits(value, flag, 1000, "s");

function comparatorOf(value: string | undefined) {
  if (value === undefined) return undefined;
  return COMPARATOR_SYMBOLS[value] ?? oneOf(value, COMPARATORS, "--comparator");
}

// ---------- rules ----------

const RULE_OPTIONS = [
  { flag: "--name <name>", description: "Name" },
  { flag: "--comparator <op>", description: "gt | gte | lt | lte | eq | neq (or > >= < <= = !=)" },
  { flag: "--threshold <n>", description: "Alert when the value crosses this", type: "number" as const },
  { flag: "--window <duration>", description: "Window evaluated each tick, e.g. 5m (minutes if bare)" },
  { flag: "--every <duration>", description: "How often to evaluate, 1m–60m (default 1m)" },
  { flag: "--severity <s>", description: "warning | critical" },
  { flag: "--breaches <n>", description: "Consecutive breaches before it fires", type: "number" as const },
  { flag: "--recoveries <n>", description: "Consecutive healthy ticks before it resolves", type: "number" as const },
  { flag: "--no-data <mode>", description: "skip | zero | alert" },
  { flag: "--renotify <duration>", description: "Remind while firing, e.g. 1h (0 disables reminders)" },
  { flag: "--destination <id>", description: "Destination id (repeatable)", type: "array" as const },
  { flag: "--enable", description: "Enable it", type: "boolean" as const },
  { flag: "--disable", description: "Disable it", type: "boolean" as const },
  ...CALC_OPTIONS.filter((o) => !o.flag.startsWith("--order-by") && !o.flag.startsWith("--bucket")),
  ...FILTER_OPTIONS,
  { flag: "--file <path|->", description: "Rule JSON (flags override its fields)" },
];

async function ruleBody(ctx: Parameters<Command["execute"]>[0], args: Args): Promise<Record<string, unknown>> {
  const file = str(args, "file");
  const base = file ? await readJsonObject(ctx, file) : {};
  if (base.query) base.query = sanitizeExplorerQuery(base.query);
  const flags = queryFlags(args);
  const destinations = list(args, "destination");
  return {
    ...base,
    ...defined({
      name: str(args, "name"),
      comparator: comparatorOf(str(args, "comparator")),
      threshold: num(args, "threshold"),
      windowMinutes: minutes(str(args, "window"), "--window"),
      evaluationIntervalMinutes: minutes(str(args, "every"), "--every"),
      severity: oneOf(str(args, "severity"), SEVERITIES, "--severity"),
      consecutiveBreaches: num(args, "breaches"),
      consecutiveHealthy: num(args, "recoveries"),
      noData: oneOf(str(args, "noData"), NO_DATA, "--no-data"),
      renotifyMinutes: minutes(str(args, "renotify"), "--renotify"),
      destinationIds: destinations.length ? destinations : undefined,
      enabled: toggle(args, "enable", "disable"),
      query: hasQueryFlags(flags) ? explorerQueryFromFlags({ ...flags, view: "calculations" }, ctx.now()).query : undefined,
    }),
  };
}

const rulePath = (ctx: Context, args: Args) => ctx.wsPath("alerts", "rules", positional(args, 0, "id"));

const rules: Command[] = [
  {
    name: "alerts rules list",
    auth: "api",
    description: "List alert rules with their state",
    examples: ["loglane alerts rules list"],
    async execute(ctx) {
      const data = await ctx.client().get<{ rules: Rule[] }>(await ctx.wsPath("alerts", "rules"));
      ctx.table(
        data,
        data.rules,
        [
          { header: "ID", value: (r) => r.id },
          { header: "Name", value: (r) => r.name, max: 40 },
          { header: "Status", value: (r) => (r.status === "firing" ? ctx.s.red(r.status) : r.status) },
          { header: "Severity", value: (r) => r.severity },
          { header: "Condition", value: (r) => `${r.comparator} ${r.threshold} over ${r.windowMinutes}m` },
          { header: "Open", value: (r) => r.openIncidents, align: "right" },
          { header: "Last run", key: "lastEvaluatedAt", value: (r) => r.lastEvaluatedAt },
        ],
        "No alert rules. Create one with `loglane alerts rules create`.",
      );
    },
  },
  {
    name: "alerts rules get",
    auth: "api",
    description: "Show an alert rule, its query and per-group state",
    positional: [{ name: "id", description: "Rule id" }],
    examples: ["loglane alerts rules get alr_…"],
    async execute(ctx, args) {
      ctx.show(await ctx.client().get(await rulePath(ctx, args)));
    },
  },
  {
    name: "alerts rules create",
    auth: "api",
    description: "Create an alert rule on a calculation query",
    options: RULE_OPTIONS,
    examples: [
      'loglane alerts rules create --name "API 5xx" --calc count --filter "$metadata.statusCode >= 500" --service api --comparator ">" --threshold 10 --window 5m --destination dst_…',
      'loglane alerts rules create --name "Slow checkout" --calc "p90($metadata.duration)" --service checkout --comparator gt --threshold 1500 --window 10m --severity critical',
      "loglane alerts rules create --file rule.json",
    ],
    async execute(ctx, args) {
      const body = await ruleBody(ctx, args);
      for (const [key, flag] of [
        ["name", "--name"],
        ["comparator", "--comparator"],
        ["threshold", "--threshold"],
        ["windowMinutes", "--window"],
        ["query", "--calc"],
      ] as const) {
        if (body[key] === undefined) throw new CLIError(`Missing ${flag}`, ExitCode.USAGE, "Add --help for an example");
      }
      const rule = await ctx.client().post<Rule>(await ctx.wsPath("alerts", "rules"), body);
      ctx.done(rule, `Created rule ${rule.name} (${rule.id})`);
    },
  },
  {
    name: "alerts rules update",
    auth: "api",
    description: "Change an alert rule: threshold, window, destinations, enabled/disabled, query…",
    positional: [{ name: "id", description: "Rule id" }],
    options: RULE_OPTIONS,
    examples: [
      "loglane alerts rules update alr_… --threshold 25",
      "loglane alerts rules update alr_… --disable",
      "loglane alerts rules update alr_… --destination dst_a --destination dst_b",
    ],
    async execute(ctx, args) {
      const rule = await patchVersioned<Rule>(ctx.client(), await rulePath(ctx, args), await ruleBody(ctx, args));
      ctx.done(rule, `Updated ${rule.name} (version ${rule.version})`);
    },
  },
  {
    name: "alerts rules delete",
    auth: "api",
    description: "Delete an alert rule",
    positional: [{ name: "id", description: "Rule id" }],
    options: [YES_OPTION],
    examples: ["loglane alerts rules delete alr_… --yes"],
    async execute(ctx, args) {
      const id = positional(args, 0, "id");
      await confirm(ctx, args, `Delete alert rule ${id}?`);
      ctx.done(await ctx.client().delete(await rulePath(ctx, args)), `Deleted ${id}`);
    },
  },
  {
    name: "alerts rules preview",
    auth: "api",
    description: "Evaluate a draft rule now, without saving it",
    options: RULE_OPTIONS.filter((o) =>
      ["--comparator", "--threshold", "--window", "--no-data", "--calc", "--group-by", "--dataset", "--filter", "--or", "--service", "--level", "--file"].some((f) =>
        o.flag.startsWith(f),
      ),
    ),
    examples: ["loglane alerts rules preview --calc count --service api --level error --comparator gt --threshold 5 --window 5m"],
    async execute(ctx, args) {
      const body = pick(await ruleBody(ctx, args), ["query", "comparator", "threshold", "windowMinutes", "noData"]);
      ctx.show(await ctx.client().post(await ctx.wsPath("alerts", "rules", "preview"), body));
    },
  },
  {
    name: "alerts rules evaluate",
    auth: "api",
    description: "Evaluate a saved rule now and show each group's value (changes nothing)",
    positional: [{ name: "id", description: "Rule id" }],
    examples: ["loglane alerts rules evaluate alr_…"],
    async execute(ctx, args) {
      ctx.show(await ctx.client().post(`${await rulePath(ctx, args)}/evaluate`));
    },
  },
];

// ---------- incidents ----------

const incidentPath = (ctx: Context, args: Args) => ctx.wsPath("alerts", "incidents", positional(args, 0, "id"));

const incidents: Command[] = [
  {
    name: "alerts incidents list",
    auth: "api",
    description: "List incidents, open first, then newest",
    options: [
      { flag: "--status <s>", description: "open | resolved" },
      { flag: "--source <id>", description: "Only incidents from this rule or heartbeat" },
      { flag: "--limit <n>", description: "Max incidents (max 500)", type: "number" },
    ],
    examples: ["loglane alerts incidents list --status open", "loglane alerts incidents list --source alr_…"],
    async execute(ctx, args) {
      const query = { status: oneOf(str(args, "status"), ["open", "resolved"] as const, "--status"), sourceId: str(args, "source"), limit: num(args, "limit") };
      const data = await ctx.client().get<{ incidents: Incident[] }>(await ctx.wsPath("alerts", "incidents"), query);
      ctx.table(
        data,
        data.incidents,
        [
          { header: "ID", value: (i) => i.id },
          { header: "Status", value: (i) => (i.status === "open" ? ctx.s.red(i.acknowledgedAt ? "open (ack)" : "open") : i.status) },
          { header: "Severity", value: (i) => i.severity },
          { header: "Title", value: (i) => i.title, max: 50 },
          { header: "Group", value: (i) => i.groupLabel, max: 30 },
          { header: "Value", value: (i) => i.lastValue, align: "right" },
          { header: "Opened", key: "openedAt", value: (i) => i.openedAt },
          { header: "Resolved", key: "resolvedAt", value: (i) => i.resolvedAt },
        ],
        "No incidents.",
      );
    },
  },
  {
    name: "alerts incidents get",
    auth: "api",
    description: "Show an incident and its timeline",
    positional: [{ name: "id", description: "Incident id" }],
    examples: ["loglane alerts incidents get inc_…"],
    async execute(ctx, args) {
      const data = await ctx.client().get<{ incident: Incident; events: Array<Record<string, unknown>> }>(await incidentPath(ctx, args));
      if (ctx.json) return ctx.printJson(data);
      ctx.show(data.incident);
      if (data.events.length) {
        ctx.out("");
        ctx.table(
          data,
          data.events,
          [
            { header: "At", key: "at", value: (e) => e.at },
            { header: "Event", value: (e) => e.kind },
            { header: "By", value: (e) => e.actor },
            { header: "Destination", value: (e) => e.destinationId },
            { header: "OK", value: (e) => e.ok },
            { header: "Detail", value: (e) => e.detail, max: 60 },
          ],
          "",
        );
      }
    },
  },
  {
    name: "alerts incidents ack",
    auth: "api",
    description: "Acknowledge an open incident (stops reminders)",
    positional: [{ name: "id", description: "Incident id" }],
    examples: ["loglane alerts incidents ack inc_…"],
    async execute(ctx, args) {
      const incident = await ctx.client().post<Incident>(`${await incidentPath(ctx, args)}/acknowledge`);
      ctx.done(incident, `Acknowledged ${incident.id}`);
    },
  },
  {
    name: "alerts incidents resolve",
    auth: "api",
    description: "Resolve an incident by hand",
    positional: [{ name: "id", description: "Incident id" }],
    examples: ["loglane alerts incidents resolve inc_…"],
    async execute(ctx, args) {
      const incident = await ctx.client().post<Incident>(`${await incidentPath(ctx, args)}/resolve`);
      ctx.done(incident, `Resolved ${incident.id}`);
    },
  },
];

// ---------- destinations ----------

const destinationPath = (ctx: Context, args: Args) => ctx.wsPath("alerts", "destinations", positional(args, 0, "id"));
const DESTINATION_OPTIONS = [
  { flag: "--name <name>", description: "Name" },
  { flag: "--url <url>", description: "webhook, slack, discord: the URL to post to" },
  { flag: "--to <email>", description: "email: recipient (repeatable)", type: "array" as const },
  { flag: "--enable", description: "Enable it", type: "boolean" as const },
  { flag: "--disable", description: "Disable it", type: "boolean" as const },
];

// --url names the destination's URL here; the Loglane origin then comes from LOGLANE_URL or the profile.
const destinations: Command[] = [
  {
    name: "alerts destinations list",
    auth: "api",
    description: "List notification destinations",
    examples: ["loglane alerts destinations list"],
    async execute(ctx) {
      const data = await ctx.client().get<{ destinations: Destination[] }>(await ctx.wsPath("alerts", "destinations"));
      ctx.table(
        data,
        data.destinations,
        [
          { header: "ID", value: (d) => d.id },
          { header: "Name", value: (d) => d.name, max: 30 },
          { header: "Type", value: (d) => d.type },
          { header: "Target", value: (d) => d.config.urlHost ?? d.config.to?.join(", "), max: 40 },
          { header: "State", value: (d) => (d.enabled ? "enabled" : "disabled") },
          { header: "Last delivery", key: "lastDeliveryAt", value: (d) => d.lastDeliveryAt },
          { header: "Error", value: (d) => d.lastDeliveryError, max: 40 },
        ],
        "No destinations. Add one with `loglane alerts destinations create`.",
      );
    },
  },
  {
    name: "alerts destinations get",
    auth: "api",
    description: "Show a destination",
    positional: [{ name: "id", description: "Destination id" }],
    examples: ["loglane alerts destinations get dst_…"],
    async execute(ctx, args) {
      ctx.show(await ctx.client().get(await destinationPath(ctx, args)));
    },
  },
  {
    name: "alerts destinations create",
    auth: "api",
    description: "Add a webhook, Slack, Discord or email destination",
    options: [{ flag: "--type <type>", description: DESTINATION_TYPES.join(" | ") }, ...DESTINATION_OPTIONS, { flag: "--webhook-url <url>", description: "Same as --url" }],
    examples: [
      'loglane alerts destinations create --type slack --name "#alerts" --url https://hooks.slack.com/services/…',
      "loglane alerts destinations create --type email --name On-call --to oncall@example.com",
    ],
    async execute(ctx, args) {
      const type = oneOf(str(args, "type"), DESTINATION_TYPES, "--type");
      const name = str(args, "name");
      if (!type || !name) throw new CLIError(!type ? "Missing --type" : "Missing --name", ExitCode.USAGE);
      const body: Record<string, unknown> = { type, name, ...defined({ enabled: toggle(args, "enable", "disable") }) };
      if (type === "email") {
        if (!list(args, "to").length) throw new CLIError("Missing --to", ExitCode.USAGE, "An email destination needs at least one --to");
        body.to = list(args, "to");
      } else {
        const url = str(args, "url") ?? str(args, "webhookUrl");
        if (!url) throw new CLIError("Missing --url", ExitCode.USAGE, "The webhook URL to post to");
        body.url = url;
      }
      const data = await ctx.client().post<{ destination: Destination; signingSecret: string | null }>(await ctx.wsPath("alerts", "destinations"), body);
      ctx.done(data, `Created destination ${data.destination.name} (${data.destination.id})${data.signingSecret ? `\nSigning secret (shown once): ${data.signingSecret}` : ""}`);
    },
  },
  {
    name: "alerts destinations update",
    auth: "api",
    description: "Change a destination's name, URL, recipients, or enable or disable it",
    positional: [{ name: "id", description: "Destination id" }],
    options: [...DESTINATION_OPTIONS, { flag: "--webhook-url <url>", description: "Same as --url" }],
    examples: ["loglane alerts destinations update dst_… --disable", "loglane alerts destinations update dst_… --to a@example.com --to b@example.com"],
    async execute(ctx, args) {
      const to = list(args, "to");
      const patch = defined({
        name: str(args, "name"),
        url: str(args, "url") ?? str(args, "webhookUrl"),
        to: to.length ? to : undefined,
        enabled: toggle(args, "enable", "disable"),
      });
      const d = await patchVersioned<Destination>(ctx.client(), await destinationPath(ctx, args), patch);
      ctx.done(d, `Updated ${d.name}`);
    },
  },
  {
    name: "alerts destinations delete",
    auth: "api",
    description: "Delete a destination",
    positional: [{ name: "id", description: "Destination id" }],
    options: [YES_OPTION],
    examples: ["loglane alerts destinations delete dst_… --yes"],
    async execute(ctx, args) {
      const id = positional(args, 0, "id");
      await confirm(ctx, args, `Delete destination ${id}?`);
      ctx.done(await ctx.client().delete(await destinationPath(ctx, args)), `Deleted ${id}`);
    },
  },
  {
    name: "alerts destinations test",
    auth: "api",
    description: "Send a test notification through the real delivery path",
    positional: [{ name: "id", description: "Destination id" }],
    examples: ["loglane alerts destinations test dst_…"],
    async execute(ctx, args) {
      const result = await ctx.client().post<{ ok: boolean; status: number | null; error: string | null; attempts: number }>(`${await destinationPath(ctx, args)}/test`);
      if (ctx.json) ctx.printJson(result);
      else
        ctx.out(
          result.ok
            ? `Delivered (status ${result.status ?? "ok"}, ${result.attempts} attempt${result.attempts === 1 ? "" : "s"})`
            : ctx.s.red(`Failed: ${plain(result.error ?? `status ${result.status}`)}`),
        );
      if (!result.ok) ctx.exitCode = ExitCode.GENERAL;
    },
  },
];

// ---------- heartbeats ----------

const heartbeatPath = (ctx: Context, args: Args) => ctx.wsPath("alerts", "heartbeats", positional(args, 0, "id"));
const HEARTBEAT_OPTIONS = [
  { flag: "--name <name>", description: "Name" },
  { flag: "--interval <duration>", description: "Expected ping interval, e.g. 5m, 1h (min 1m)" },
  { flag: "--grace <duration>", description: "Extra time before it counts as down" },
  { flag: "--destination <id>", description: "Destination id (repeatable)", type: "array" as const },
  { flag: "--enable", description: "Enable it", type: "boolean" as const },
  { flag: "--disable", description: "Disable it", type: "boolean" as const },
];
function heartbeatBody(args: Args) {
  const destinationIds = list(args, "destination");
  return defined({
    name: str(args, "name"),
    intervalSeconds: seconds(str(args, "interval"), "--interval"),
    graceSeconds: seconds(str(args, "grace"), "--grace"),
    destinationIds: destinationIds.length ? destinationIds : undefined,
    enabled: toggle(args, "enable", "disable"),
  });
}

const heartbeats: Command[] = [
  {
    name: "alerts heartbeats list",
    auth: "api",
    description: "List heartbeat monitors",
    examples: ["loglane alerts heartbeats list"],
    async execute(ctx) {
      const data = await ctx.client().get<{ heartbeats: Heartbeat[] }>(await ctx.wsPath("alerts", "heartbeats"));
      ctx.table(
        data,
        data.heartbeats,
        [
          { header: "ID", value: (h) => h.id },
          { header: "Name", value: (h) => h.name, max: 30 },
          { header: "Status", value: (h) => (!h.enabled ? "disabled" : h.status === "down" ? ctx.s.red(h.status) : h.status) },
          { header: "Every", value: (h) => `${Math.round(h.intervalSeconds / 60)}m` },
          { header: "Last ping", key: "lastPingAt", value: (h) => h.lastPingAt },
          { header: "Ping URL", value: (h) => h.pingUrl, max: 80 },
        ],
        "No heartbeats. Create one with `loglane alerts heartbeats create --name … --interval 1h`.",
      );
    },
  },
  {
    name: "alerts heartbeats get",
    auth: "api",
    description: "Show a heartbeat monitor and its ping URL",
    positional: [{ name: "id", description: "Heartbeat id" }],
    examples: ["loglane alerts heartbeats get hbt_…"],
    async execute(ctx, args) {
      ctx.show(await ctx.client().get(await heartbeatPath(ctx, args)));
    },
  },
  {
    name: "alerts heartbeats create",
    auth: "api",
    description: "Create a heartbeat monitor for a cron job",
    options: HEARTBEAT_OPTIONS,
    examples: ['loglane alerts heartbeats create --name "Nightly backup" --interval 24h --grace 30m --destination dst_…'],
    async execute(ctx, args) {
      const body = heartbeatBody(args);
      if (!body.name || !body.intervalSeconds) throw new CLIError(!body.name ? "Missing --name" : "Missing --interval", ExitCode.USAGE);
      const h = await ctx.client().post<Heartbeat>(await ctx.wsPath("alerts", "heartbeats"), body);
      ctx.done(h, `Created heartbeat ${h.name} (${h.id})\nPing it from your job: curl -fsS ${h.pingUrl}`);
    },
  },
  {
    name: "alerts heartbeats update",
    auth: "api",
    description: "Change a heartbeat monitor",
    positional: [{ name: "id", description: "Heartbeat id" }],
    options: HEARTBEAT_OPTIONS,
    examples: ["loglane alerts heartbeats update hbt_… --interval 2h", "loglane alerts heartbeats update hbt_… --disable"],
    async execute(ctx, args) {
      const h = await patchVersioned<Heartbeat>(ctx.client(), await heartbeatPath(ctx, args), heartbeatBody(args));
      ctx.done(h, `Updated ${h.name}`);
    },
  },
  {
    name: "alerts heartbeats delete",
    auth: "api",
    description: "Delete a heartbeat monitor",
    positional: [{ name: "id", description: "Heartbeat id" }],
    options: [YES_OPTION],
    examples: ["loglane alerts heartbeats delete hbt_… --yes"],
    async execute(ctx, args) {
      const id = positional(args, 0, "id");
      await confirm(ctx, args, `Delete heartbeat ${id}?`);
      ctx.done(await ctx.client().delete(await heartbeatPath(ctx, args)), `Deleted ${id}`);
    },
  },
  {
    name: "alerts heartbeats ping",
    auth: "api",
    description: "Ping a heartbeat now (or report a failure with --fail)",
    positional: [{ name: "id", description: "Heartbeat id" }],
    options: [{ flag: "--fail", description: "Report that the job failed", type: "boolean" }],
    examples: ["loglane alerts heartbeats ping hbt_…", "loglane alerts heartbeats ping hbt_… --fail"],
    async execute(ctx, args) {
      const h = await ctx.client().get<Heartbeat>(await heartbeatPath(ctx, args));
      const url = args.flags.fail ? `${h.pingUrl}/fail` : h.pingUrl;
      const response = await ctx.clientFor(ctx.requireUrl()).request({ method: "POST", path: url, noAuth: true });
      ctx.done(response, `Pinged ${h.name}${args.flags.fail ? " (failure)" : ""}`);
    },
  },
];

export const alertCommands: Command[] = [...rules, ...incidents, ...destinations, ...heartbeats];

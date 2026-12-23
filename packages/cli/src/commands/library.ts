import { type Args, num, oneOf, positional, str } from "../args";
import { enc } from "../client";
import type { Command } from "../command";
import type { Context } from "../context";
import { CLIError, ExitCode } from "../errors";
import { pick, plain, truncate } from "../output";
import { explorerQueryFromFlags, hasQueryFlags, type QueryView, requestFromExplorer, sanitizeExplorerQuery } from "../query";
import { parseDuration, rangeFromFlags } from "../time";
import {
  CALC_OPTIONS,
  confirm,
  defined,
  FILTER_OPTIONS,
  patchVersioned,
  printQueryResult,
  type QueryResult,
  queryFlags,
  readJsonObject,
  SEARCH_OPTIONS,
  TIME_OPTIONS,
  timeFlags,
  webUrl,
  YES_OPTION,
} from "./helpers";

type SavedQuery = {
  id: string;
  name: string;
  description: string | null;
  query: Record<string, unknown>;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
};
type Widget = { id: string; title: string; type: string; width: number; query: Record<string, unknown> };
type Dashboard = {
  id: string;
  name: string;
  description: string | null;
  widgets: Widget[];
  defaultRange: unknown;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
};
type Share = {
  id: string;
  dashboardId: string;
  widgetId: string | null;
  path: string;
  tokenHint: string;
  createdAt: number;
  expiresAt: number | null;
  lastViewedAt: number | null;
};

const QUERY_SOURCE = [
  { flag: "--file <path|->", description: "Explorer query JSON (as saved by the web app); - reads stdin" },
  { flag: "--view <view>", description: "events | calculations | traces | invocations (with query flags)" },
  ...FILTER_OPTIONS,
  ...SEARCH_OPTIONS,
  ...CALC_OPTIONS,
  ...TIME_OPTIONS,
  { flag: "--limit <n>", description: "Group rows for calculations (max 100)", type: "number" as const },
];

/** The explorer query to save: from --file, or built from query flags. Undefined when neither is given. */
async function queryInput(ctx: Context, args: Args): Promise<Record<string, unknown> | undefined> {
  const file = str(args, "file");
  const flags = queryFlags(args);
  if (file) {
    if (hasQueryFlags(flags)) throw new CLIError("Pass either --file or query flags, not both", ExitCode.USAGE);
    return sanitizeExplorerQuery(await readJsonObject(ctx, file)) as unknown as Record<string, unknown>;
  }
  if (!hasQueryFlags(flags) && !flags.view) return undefined;
  const { query } = explorerQueryFromFlags(flags, ctx.now());
  return query as unknown as Record<string, unknown>;
}

/** Runs a stored explorer query over its own range, or the one the flags give. */
async function runExplorer(ctx: Context, args: Args, stored: Record<string, unknown>, fallbackRange?: unknown): Promise<QueryResult> {
  const now = ctx.now();
  const query = sanitizeExplorerQuery({ ...stored, ...(stored.range ? {} : fallbackRange ? { range: fallbackRange } : {}) });
  const t = timeFlags(args);
  if (t.last || t.from || t.to) query.range = rangeFromFlags(t, now);
  const request = requestFromExplorer(query, now, { view: stored.view as QueryView | undefined, limit: num(args, "limit") });
  return ctx.client().post<QueryResult>(await ctx.wsPath("telemetry", "query"), request);
}

// ---------- saved queries ----------

const queries: Command[] = [
  {
    name: "queries list",
    auth: "api",
    description: "List saved queries, most recently changed first",
    examples: ["loglane queries list", "loglane queries list --json"],
    async execute(ctx) {
      const data = await ctx.client().get<{ queries: SavedQuery[] }>(await ctx.wsPath("queries"));
      ctx.table(
        data,
        data.queries,
        [
          { header: "ID", value: (q) => q.id },
          { header: "Name", value: (q) => q.name, max: 40 },
          { header: "View", value: (q) => q.query.view },
          { header: "Description", value: (q) => q.description, max: 50 },
          { header: "Updated", key: "updatedAt", value: (q) => q.updatedAt },
        ],
        "No saved queries yet. Save one with `loglane queries create --name … --calc count`.",
      );
    },
  },
  {
    name: "queries get",
    auth: "api",
    description: "Show a saved query",
    positional: [{ name: "id", description: "Saved query id" }],
    examples: ["loglane queries get qry_…", "loglane queries get qry_… --json > query.json"],
    async execute(ctx, args) {
      const saved = await ctx.client().get<SavedQuery>(await ctx.wsPath("queries", positional(args, 0, "id")));
      ctx.show(saved);
    },
  },
  {
    name: "queries create",
    auth: "api",
    description: "Save a query, from a JSON file or from query flags",
    options: [{ flag: "--name <name>", description: "Name (required)" }, { flag: "--description <text>", description: "Description" }, ...QUERY_SOURCE],
    examples: [
      'loglane queries create --name "Errors by service" --calc count --level error --group-by $metadata.service --last 24h',
      'loglane queries create --name "Slow checkout" --file query.json',
    ],
    async execute(ctx, args) {
      const name = str(args, "name");
      if (!name) throw new CLIError("Missing --name", ExitCode.USAGE);
      const query = await queryInput(ctx, args);
      if (!query) throw new CLIError("Missing the query", ExitCode.USAGE, "Pass --file query.json, or query flags such as --calc count --group-by $metadata.service");
      const saved = await ctx.client().post<SavedQuery>(await ctx.wsPath("queries"), defined({ name, description: str(args, "description"), query }));
      ctx.done(saved, `Saved query ${saved.name} (${saved.id})`);
    },
  },
  {
    name: "queries update",
    auth: "api",
    description: "Rename a saved query, or replace its description or query",
    positional: [{ name: "id", description: "Saved query id" }],
    options: [{ flag: "--name <name>", description: "New name" }, { flag: "--description <text>", description: "New description" }, ...QUERY_SOURCE],
    examples: ['loglane queries update qry_… --name "Errors (prod)"', "loglane queries update qry_… --file query.json"],
    async execute(ctx, args) {
      const path = await ctx.wsPath("queries", positional(args, 0, "id"));
      const patch = defined({ name: str(args, "name"), description: str(args, "description"), query: await queryInput(ctx, args) });
      const saved = await patchVersioned<SavedQuery>(ctx.client(), path, patch);
      ctx.done(saved, `Updated ${saved.name} (${saved.id}, version ${saved.version})`);
    },
  },
  {
    name: "queries delete",
    auth: "api",
    description: "Delete a saved query",
    positional: [{ name: "id", description: "Saved query id" }],
    options: [YES_OPTION],
    examples: ["loglane queries delete qry_… --yes"],
    async execute(ctx, args) {
      const id = positional(args, 0, "id");
      await confirm(ctx, args, `Delete saved query ${id}?`);
      ctx.done(await ctx.client().delete(await ctx.wsPath("queries", id)), `Deleted ${id}`);
    },
  },
  {
    name: "queries run",
    auth: "api",
    description: "Run a saved query, over its own range or the one you give",
    positional: [{ name: "id", description: "Saved query id" }],
    options: [...TIME_OPTIONS, { flag: "--limit <n>", description: "Rows (events/traces) or groups", type: "number" }],
    examples: ["loglane queries run qry_…", "loglane queries run qry_… --last 7d --json"],
    async execute(ctx, args) {
      const saved = await ctx.client().get<SavedQuery>(await ctx.wsPath("queries", positional(args, 0, "id")));
      const result = await runExplorer(ctx, args, saved.query);
      if (!ctx.json) ctx.note(ctx.s.bold(plain(saved.name)));
      printQueryResult(ctx, result);
    },
  },
];

// ---------- dashboards ----------

const WIDGET_TYPES = ["timeseries", "stacked", "bar", "statistic", "table", "heatmap"] as const;
const dashboardPath = (ctx: Context, args: Args) => ctx.wsPath("dashboards", positional(args, 0, "id"));

const dashboards: Command[] = [
  {
    name: "dashboards list",
    auth: "api",
    description: "List dashboards",
    examples: ["loglane dashboards list"],
    async execute(ctx) {
      const data = await ctx.client().get<{ dashboards: Dashboard[] }>(await ctx.wsPath("dashboards"));
      ctx.table(
        data,
        data.dashboards,
        [
          { header: "ID", value: (d) => d.id },
          { header: "Name", value: (d) => d.name, max: 40 },
          { header: "Widgets", value: (d) => d.widgets.length, align: "right" },
          { header: "Updated", key: "updatedAt", value: (d) => d.updatedAt },
        ],
        "No dashboards yet. Create one with `loglane dashboards create --name …`.",
      );
    },
  },
  {
    name: "dashboards get",
    auth: "api",
    description: "Show a dashboard and its widgets",
    positional: [{ name: "id", description: "Dashboard id" }],
    examples: ["loglane dashboards get dsh_…", "loglane dashboards get dsh_… --json > dashboard.json"],
    async execute(ctx, args) {
      const d = await ctx.client().get<Dashboard>(await dashboardPath(ctx, args));
      if (ctx.json) return ctx.printJson(d);
      ctx.show(d, { ...pick(d, ["id", "name", "description", "defaultRange", "createdBy", "createdAt", "updatedAt", "version"]), url: await ctx.appUrl(`/dashboards/${d.id}`) });
      if (d.widgets.length) {
        ctx.out("");
        ctx.table(
          d,
          d.widgets,
          [
            { header: "Widget", value: (w) => w.id },
            { header: "Title", value: (w) => w.title, max: 40 },
            { header: "Type", value: (w) => w.type },
            { header: "Width", value: (w) => w.width, align: "right" },
          ],
          "",
        );
      }
    },
  },
  {
    name: "dashboards create",
    auth: "api",
    description: "Create a dashboard, empty or from a JSON file (name, description, widgets, defaultRange)",
    options: [
      { flag: "--name <name>", description: "Name (required unless in the file)" },
      { flag: "--description <text>", description: "Description" },
      { flag: "--file <path|->", description: "Dashboard JSON, e.g. from `dashboards get --json`" },
    ],
    examples: ['loglane dashboards create --name "API health"', "loglane dashboards get dsh_… --json | loglane dashboards create --file - --name Copy"],
    async execute(ctx, args) {
      const file = str(args, "file");
      const base = file ? pick(await readJsonObject(ctx, file), ["name", "description", "widgets", "defaultRange"]) : {};
      if (Array.isArray(base.widgets)) base.widgets = (base.widgets as Widget[]).map(({ id: _id, ...widget }) => widget);
      const body = { ...base, ...defined({ name: str(args, "name"), description: str(args, "description") }) };
      if (!body.name) throw new CLIError("Missing --name", ExitCode.USAGE);
      const d = await ctx.client().post<Dashboard>(await ctx.wsPath("dashboards"), body);
      ctx.done(d, `Created dashboard ${d.name} (${d.id})\n${await ctx.appUrl(`/dashboards/${d.id}`)}`);
    },
  },
  {
    name: "dashboards update",
    auth: "api",
    description: "Rename a dashboard, or replace its description, widgets or default range from a file",
    positional: [{ name: "id", description: "Dashboard id" }],
    options: [
      { flag: "--name <name>", description: "New name" },
      { flag: "--description <text>", description: "New description" },
      { flag: "--range <duration>", description: "Default range, e.g. 24h; 'none' clears it" },
      { flag: "--file <path|->", description: "JSON with any of name, description, widgets, defaultRange" },
    ],
    examples: ['loglane dashboards update dsh_… --name "API health (prod)"', "loglane dashboards update dsh_… --range 7d", "loglane dashboards update dsh_… --file dashboard.json"],
    async execute(ctx, args) {
      const file = str(args, "file");
      const range = str(args, "range");
      const patch = {
        ...(file ? pick(await readJsonObject(ctx, file), ["name", "description", "widgets", "defaultRange"]) : {}),
        ...defined({ name: str(args, "name"), description: str(args, "description") }),
        ...(range ? { defaultRange: range === "none" ? null : { kind: "relative", ms: parseDuration(range, "--range") } } : {}),
      };
      const d = await patchVersioned<Dashboard>(ctx.client(), await dashboardPath(ctx, args), patch);
      ctx.done(d, `Updated ${d.name} (${d.id}, version ${d.version})`);
    },
  },
  {
    name: "dashboards delete",
    auth: "api",
    description: "Delete a dashboard and its share links",
    positional: [{ name: "id", description: "Dashboard id" }],
    options: [YES_OPTION],
    examples: ["loglane dashboards delete dsh_… --yes"],
    async execute(ctx, args) {
      const id = positional(args, 0, "id");
      await confirm(ctx, args, `Delete dashboard ${id}?`);
      ctx.done(await ctx.client().delete(await dashboardPath(ctx, args)), `Deleted ${id}`);
    },
  },
  {
    name: "dashboards run",
    auth: "api",
    description: "Run a dashboard's widgets (or one) over its default range or yours",
    positional: [{ name: "id", description: "Dashboard id" }],
    options: [{ flag: "--widget <id>", description: "Only this widget" }, ...TIME_OPTIONS],
    examples: ["loglane dashboards run dsh_…", "loglane dashboards run dsh_… --widget wdg_… --last 24h --json"],
    async execute(ctx, args) {
      const d = await ctx.client().get<Dashboard>(await dashboardPath(ctx, args));
      const only = str(args, "widget");
      const widgets = only ? d.widgets.filter((w) => w.id === only) : d.widgets;
      if (only && !widgets.length) throw new CLIError(`No widget ${only} on ${d.id}`, ExitCode.USAGE, `See them with: loglane dashboards widgets list ${d.id}`);
      const fallback = d.defaultRange ?? { kind: "relative", ms: 3_600_000 };
      const results = [];
      for (const widget of widgets) {
        const result = await runExplorer(ctx, args, { ...widget.query, range: undefined }, fallback);
        results.push({ widget: pick(widget, ["id", "title", "type"]), result });
        if (!ctx.json) {
          ctx.out(ctx.s.bold(plain(widget.title)));
          printQueryResult(ctx, result);
          ctx.out("");
        }
      }
      if (ctx.json) ctx.printJson({ dashboard: pick(d, ["id", "name"]), widgets: results });
    },
  },
  {
    name: "dashboards widgets list",
    auth: "api",
    description: "List a dashboard's widgets",
    positional: [{ name: "id", description: "Dashboard id" }],
    examples: ["loglane dashboards widgets list dsh_…"],
    async execute(ctx, args) {
      const d = await ctx.client().get<Dashboard>(await dashboardPath(ctx, args));
      ctx.table(
        d.widgets,
        d.widgets,
        [
          { header: "ID", value: (w) => w.id },
          { header: "Title", value: (w) => w.title, max: 40 },
          { header: "Type", value: (w) => w.type },
          { header: "Width", value: (w) => w.width, align: "right" },
          { header: "Calculations", value: (w) => truncate(JSON.stringify(w.query.calculations ?? []), 50) },
        ],
        "No widgets yet. Add one with `loglane dashboards widgets add`.",
      );
    },
  },
  {
    name: "dashboards widgets add",
    auth: "api",
    description: "Add a widget, from a calculation query in flags or a JSON file",
    positional: [{ name: "id", description: "Dashboard id" }],
    options: [
      { flag: "--title <title>", description: "Title (required)" },
      { flag: "--type <type>", description: `${WIDGET_TYPES.join(" | ")} (default timeseries)` },
      { flag: "--width <cols>", description: "4, 6 or 12 columns (default 6)", type: "number" },
      ...QUERY_SOURCE.filter((o) => !o.flag.startsWith("--view") && !o.flag.startsWith("--last") && !o.flag.startsWith("--from") && !o.flag.startsWith("--to")),
    ],
    examples: [
      'loglane dashboards widgets add dsh_… --title "Requests" --calc count --group-by $metadata.service',
      'loglane dashboards widgets add dsh_… --title "p90 latency" --type statistic --width 4 --calc "p90($metadata.duration)"',
    ],
    async execute(ctx, args) {
      const client = ctx.client();
      const title = str(args, "title");
      if (!title) throw new CLIError("Missing --title", ExitCode.USAGE);
      const type = oneOf(str(args, "type"), WIDGET_TYPES, "--type") ?? "timeseries";
      const width = num(args, "width") ?? 6;
      if (![4, 6, 12].includes(width)) throw new CLIError("--width takes 4, 6 or 12", ExitCode.USAGE);
      const query = await queryInput(ctx, { ...args, flags: { ...args.flags, view: "calculations" } });
      if (query?.view !== "calculations")
        throw new CLIError("A widget needs a calculation query", ExitCode.USAGE, "Pass --calc count (and optionally --group-by), or --file with a calculations query");
      const d = await client.get<Dashboard>(await dashboardPath(ctx, args));
      const updated = await patchVersioned<Dashboard>(client, await dashboardPath(ctx, args), { widgets: [...d.widgets, { title, type, width, query }] }, d);
      const added = updated.widgets[updated.widgets.length - 1];
      ctx.done(updated, `Added widget ${title}${added ? ` (${added.id})` : ""} to ${updated.name}`);
    },
  },
  {
    name: "dashboards widgets remove",
    auth: "api",
    description: "Remove a widget from a dashboard",
    positional: [
      { name: "id", description: "Dashboard id" },
      { name: "widgetId", description: "Widget id" },
    ],
    options: [YES_OPTION],
    examples: ["loglane dashboards widgets remove dsh_… wdg_… --yes"],
    async execute(ctx, args) {
      const client = ctx.client();
      const widgetId = positional(args, 1, "widgetId");
      const d = await client.get<Dashboard>(await dashboardPath(ctx, args));
      if (!d.widgets.some((w) => w.id === widgetId)) throw new CLIError(`No widget ${widgetId} on ${d.id}`, ExitCode.USAGE);
      await confirm(ctx, args, `Remove widget ${widgetId} from ${d.name}?`);
      const updated = await patchVersioned<Dashboard>(client, await dashboardPath(ctx, args), { widgets: d.widgets.filter((w) => w.id !== widgetId) }, d);
      ctx.done(updated, `Removed ${widgetId} from ${updated.name}`);
    },
  },
];

// ---------- share links ----------

const sharesPath = async (ctx: Context, args: Args) => `${await dashboardPath(ctx, args)}/shares`;
const shareRow = (ctx: Context, share: Share) => ({ ...share, url: webUrl(ctx, share.path) });

const shares: Command[] = [
  {
    name: "dashboards share list",
    auth: "api",
    description: "List a dashboard's public links",
    positional: [{ name: "id", description: "Dashboard id" }],
    examples: ["loglane dashboards share list dsh_…"],
    async execute(ctx, args) {
      const data = await ctx.client().get<{ shares: Share[] }>(await sharesPath(ctx, args));
      ctx.table(
        data,
        data.shares,
        [
          { header: "ID", value: (s) => s.id },
          { header: "Widget", value: (s) => s.widgetId ?? "(whole dashboard)" },
          { header: "Token", value: (s) => `…${s.tokenHint}` },
          { header: "Expires", key: "expiresAt", value: (s) => s.expiresAt ?? "never" },
          { header: "Last viewed", key: "lastViewedAt", value: (s) => s.lastViewedAt },
        ],
        "No public links. Make one with `loglane dashboards share create <id>`.",
      );
    },
  },
  {
    name: "dashboards share create",
    auth: "api",
    description: "Make a public link to a dashboard, or to one widget",
    positional: [{ name: "id", description: "Dashboard id" }],
    options: [
      { flag: "--widget <id>", description: "Link just this widget (embeddable)" },
      { flag: "--expires <duration>", description: "Stop working after this long, e.g. 7d (default never)" },
    ],
    examples: ["loglane dashboards share create dsh_…", "loglane dashboards share create dsh_… --widget wdg_… --expires 30d"],
    async execute(ctx, args) {
      const expires = str(args, "expires");
      const body = defined({ widgetId: str(args, "widget"), expiresAt: expires ? ctx.now() + parseDuration(expires, "--expires") : undefined });
      const share = await ctx.client().post<Share>(await sharesPath(ctx, args), body);
      const row = shareRow(ctx, share);
      ctx.done(row, `${row.url}\nAnyone with this link can see ${share.widgetId ? "the widget" : "the dashboard"}; it never shows the queries.`);
    },
  },
  {
    name: "dashboards share rotate",
    auth: "api",
    description: "Replace a link's token; the old link stops working",
    positional: [
      { name: "id", description: "Dashboard id" },
      { name: "shareId", description: "Share id" },
    ],
    examples: ["loglane dashboards share rotate dsh_… shr_…"],
    async execute(ctx, args) {
      const share = await ctx.client().post<Share>(`${await sharesPath(ctx, args)}/${enc(positional(args, 1, "shareId"))}/rotate`);
      const row = shareRow(ctx, share);
      ctx.done(row, row.url);
    },
  },
  {
    name: "dashboards share revoke",
    auth: "api",
    description: "Disable a public link",
    positional: [
      { name: "id", description: "Dashboard id" },
      { name: "shareId", description: "Share id" },
    ],
    options: [YES_OPTION],
    examples: ["loglane dashboards share revoke dsh_… shr_… --yes"],
    async execute(ctx, args) {
      const shareId = positional(args, 1, "shareId");
      await confirm(ctx, args, `Disable link ${shareId}?`);
      ctx.done(await ctx.client().delete(`${await sharesPath(ctx, args)}/${enc(shareId)}`), `Revoked ${shareId}`);
    },
  },
];

export const libraryCommands: Command[] = [...queries, ...dashboards, ...shares];

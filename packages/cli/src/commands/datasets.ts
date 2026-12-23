import { type Args, list, num, oneOf, positional, str, toggle } from "../args";
import type { Command } from "../command";
import type { Context } from "../context";
import { CLIError, ExitCode } from "../errors";
import { pick } from "../output";
import { confirm, defined, parseJson, patchVersioned, readJsonObject, readJsonSource, YES_OPTION } from "./helpers";

type Rule = { id: string; name: string; enabled: boolean; disabledAt?: number | null; when: Condition[]; action: string; rate?: number; keys?: string[]; pattern?: string };
type Condition = { field: string; key?: string; operation: string; value?: string };
type Dataset = {
  id: string;
  slug: string;
  description: string | null;
  enabled: boolean;
  disabledAt: number | null;
  scrub: boolean;
  scrubDetectors: string[];
  rules: Rule[];
  generated: boolean;
  createdAt: number;
  updatedAt: number;
  version: number;
};

const CONDITION_FIELDS = ["service", "type", "level", "message", "name", "attribute"] as const;
const CONDITION_OPERATIONS = ["is", "is_not", "one_of", "contains", "not_contains", "starts_with", "regex", "exists", "not_exists"] as const;
const RULE_ACTIONS = ["drop", "sample", "mask", "remove", "extract"] as const;
const SCRUB_DETECTORS = ["jwt", "bearer", "api_key", "card", "email", "ip"];

/** `service is api`, `level one_of debug,trace`, `attribute.user.email exists`. */
export function parseCondition(input: string): Condition {
  const match = input.trim().match(/^(\S+)\s+([a-z_]+)(?:\s+(.*))?$/);
  if (!match) throw new CLIError(`Invalid condition: "${input}"`, ExitCode.USAGE, 'Write conditions as "field op value", e.g. "service is api" or "attribute.user.email exists"');
  const [, target = "", operation = "", value] = match;
  const [field = "", ...rest] = target.split(".");
  oneOf(field, CONDITION_FIELDS, "condition field");
  oneOf(operation, CONDITION_OPERATIONS, "condition operation");
  const condition: Condition = { field, operation };
  if (field === "attribute") {
    if (!rest.length) throw new CLIError("An attribute condition names its key: attribute.<key>", ExitCode.USAGE);
    condition.key = rest.join(".");
  }
  if (!["exists", "not_exists"].includes(operation)) {
    if (!value?.trim()) throw new CLIError(`Condition "${input}" needs a value`, ExitCode.USAGE);
    condition.value = value.trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return condition;
}

const datasetPath = (ctx: Context, args: Args) => ctx.wsPath("datasets", positional(args, 0, "slug"));

function settingsFlags(args: Args) {
  const detectors = str(args, "scrubDetectors");
  if (detectors)
    for (const d of detectors.split(",")) if (!SCRUB_DETECTORS.includes(d)) throw new CLIError(`Unknown detector "${d}"`, ExitCode.USAGE, `Use: ${SCRUB_DETECTORS.join(", ")}`);
  return defined({
    description: str(args, "description"),
    enabled: toggle(args, "enable", "disable"),
    scrub: toggle(args, "scrub", "noScrub"),
    scrubDetectors: detectors?.split(",").filter(Boolean),
  });
}

const SETTINGS_OPTIONS = [
  { flag: "--description <text>", description: "Description" },
  { flag: "--enable", description: "Accept events", type: "boolean" as const },
  { flag: "--disable", description: "Disable it: events sent to it are dropped", type: "boolean" as const },
  { flag: "--scrub", description: "Scrub secrets from events", type: "boolean" as const },
  { flag: "--no-scrub", description: "Stop scrubbing", type: "boolean" as const },
  { flag: "--scrub-detectors <list>", description: `Comma-separated: ${SCRUB_DETECTORS.join(", ")}` },
  { flag: "--file <path|->", description: "JSON with any of description, enabled, scrub, scrubDetectors, rules" },
];

const SETTINGS_KEYS = ["description", "enabled", "scrub", "scrubDetectors", "rules"];

const ruleColumns = [
  { header: "#", value: (r: Rule & { index: number }) => r.index, align: "right" as const },
  { header: "ID", value: (r: Rule & { index: number }) => r.id },
  { header: "Name", value: (r: Rule & { index: number }) => r.name, max: 30 },
  { header: "State", value: (r: Rule & { index: number }) => (r.enabled ? "enabled" : "disabled") },
  {
    header: "Action",
    value: (r: Rule & { index: number }) => r.action + (r.rate ? ` 1/${r.rate}` : "") + (r.keys?.length ? ` ${r.keys.join(",")}` : "") + (r.pattern ? ` /${r.pattern}/` : ""),
  },
  {
    header: "When",
    value: (r: Rule & { index: number }) =>
      r.when.map((c) => `${c.field}${c.key ? `.${c.key}` : ""} ${c.operation}${c.value !== undefined ? ` ${c.value}` : ""}`).join(" and ") || "every event",
    max: 70,
  },
];

const commands: Command[] = [
  {
    name: "datasets list",
    auth: "api",
    description: "List datasets",
    examples: ["loglane datasets list"],
    async execute(ctx) {
      const data = await ctx.client().get<{ datasets: Dataset[] }>(await ctx.wsPath("datasets"));
      ctx.table(
        data,
        data.datasets,
        [
          { header: "Slug", value: (d) => d.slug },
          { header: "State", value: (d) => (d.enabled ? "enabled" : "disabled") },
          { header: "Scrub", value: (d) => d.scrub },
          { header: "Rules", value: (d) => d.rules.length, align: "right" },
          { header: "Auto", value: (d) => d.generated },
          { header: "Description", value: (d) => d.description, max: 40 },
          { header: "Updated", key: "updatedAt", value: (d) => d.updatedAt },
        ],
        "No datasets yet. They appear when events arrive, or create one with `loglane datasets create <slug>`.",
      );
    },
  },
  {
    name: "datasets get",
    auth: "api",
    description: "Show a dataset's settings and rules",
    positional: [{ name: "slug", description: "Dataset slug" }],
    examples: ["loglane datasets get web", "loglane datasets get web --json > web.json"],
    async execute(ctx, args) {
      const d = await ctx.client().get<Dataset>(await datasetPath(ctx, args));
      if (ctx.json) return ctx.printJson(d);
      ctx.show(d, pick(d, ["id", "slug", "description", "enabled", "disabledAt", "scrub", "scrubDetectors", "generated", "createdAt", "updatedAt", "version"]));
      if (d.rules.length) {
        ctx.out("");
        ctx.table(
          d,
          d.rules.map((r, index) => ({ ...r, index })),
          ruleColumns,
          "",
        );
      }
    },
  },
  {
    name: "datasets create",
    auth: "api",
    description: "Create a dataset",
    positional: [{ name: "slug", description: "1–64 letters, digits, dots, dashes or underscores" }],
    options: SETTINGS_OPTIONS,
    examples: ["loglane datasets create web --description 'Browser events' --scrub", "loglane datasets create api --file api.json"],
    async execute(ctx, args) {
      const slug = positional(args, 0, "slug");
      const file = str(args, "file");
      const body = { ...(file ? pick(await readJsonObject(ctx, file), SETTINGS_KEYS) : {}), ...settingsFlags(args), slug };
      const d = await ctx.client().post<Dataset>(await ctx.wsPath("datasets"), body);
      ctx.done(d, `Created dataset ${d.slug}`);
    },
  },
  {
    name: "datasets update",
    auth: "api",
    description: "Change a dataset's settings (and rules, with --file)",
    positional: [{ name: "slug", description: "Dataset slug" }],
    options: SETTINGS_OPTIONS,
    examples: [
      "loglane datasets update web --disable",
      "loglane datasets update web --scrub --scrub-detectors jwt,bearer,email",
      "loglane datasets get web --json | jq '.rules=[]' | loglane datasets update web --file -",
    ],
    async execute(ctx, args) {
      const file = str(args, "file");
      const patch = { ...(file ? pick(await readJsonObject(ctx, file), SETTINGS_KEYS) : {}), ...settingsFlags(args) };
      const d = await patchVersioned<Dataset>(ctx.client(), await datasetPath(ctx, args), patch);
      ctx.done(d, `Updated ${d.slug} (version ${d.version})`);
    },
  },
  {
    name: "datasets delete",
    auth: "api",
    description: "Delete a dataset's settings and rules (its events stay until retention removes them)",
    positional: [{ name: "slug", description: "Dataset slug" }],
    options: [YES_OPTION],
    examples: ["loglane datasets delete staging --yes"],
    async execute(ctx, args) {
      const slug = positional(args, 0, "slug");
      await confirm(ctx, args, `Delete dataset ${slug}?`);
      ctx.done(await ctx.client().delete(await datasetPath(ctx, args)), `Deleted ${slug}`);
    },
  },
  {
    name: "datasets test",
    auth: "api",
    description: "Dry-run an event through a dataset's rules and see what would be stored",
    positional: [{ name: "slug", description: "Dataset slug" }],
    options: [
      { flag: "--event <json>", description: "The event as inline JSON" },
      { flag: "--file <path|->", description: "The event from a file or stdin" },
      { flag: "--settings <path>", description: "Try draft settings (enabled, scrub, scrubDetectors, rules) instead of the saved ones" },
    ],
    examples: [`loglane datasets test web --event '{"message":"ok","path":"/health"}'`, "loglane datasets test web --file event.json --settings draft.json"],
    async execute(ctx, args) {
      const inline = str(args, "event");
      const file = str(args, "file");
      if (!inline && !file) throw new CLIError("Missing the event", ExitCode.USAGE, "Pass --event '{…}' or --file event.json");
      const event = inline ? parseJson(inline, "--event") : await readJsonSource(ctx, file as string);
      const settingsFile = str(args, "settings");
      const body = { event, ...(settingsFile ? { settings: await readJsonObject(ctx, settingsFile) } : {}) };
      ctx.show(await ctx.client().post(`${await datasetPath(ctx, args)}/test`, body));
    },
  },
  {
    name: "datasets rules list",
    auth: "api",
    description: "List a dataset's rules, in the order they run",
    positional: [{ name: "slug", description: "Dataset slug" }],
    examples: ["loglane datasets rules list web"],
    async execute(ctx, args) {
      const d = await ctx.client().get<Dataset>(await datasetPath(ctx, args));
      ctx.table(
        d.rules,
        d.rules.map((r, index) => ({ ...r, index })),
        ruleColumns,
        `No rules on ${d.slug}. Add one with \`loglane datasets rules add ${d.slug}\`.`,
      );
    },
  },
  {
    name: "datasets rules add",
    auth: "api",
    description: "Add a rule: drop, sample, mask, remove or extract matching events",
    positional: [{ name: "slug", description: "Dataset slug" }],
    options: [
      { flag: "--action <action>", description: RULE_ACTIONS.join(" | ") },
      { flag: "--when <condition>", description: '"field op value" (repeatable, all must match). Fields: service, type, level, message, name, attribute.<key>', type: "array" },
      { flag: "--name <name>", description: "Name" },
      { flag: "--rate <n>", description: "sample: keep 1 in n", type: "number" },
      { flag: "--key <key>", description: "mask/remove/extract: attribute key (repeatable)", type: "array" },
      { flag: "--pattern <regex>", description: "mask/extract: pattern" },
      { flag: "--disabled", description: "Add it disabled", type: "boolean" },
      { flag: "--file <path|->", description: "The rule as JSON instead of flags" },
    ],
    examples: [
      'loglane datasets rules add web --action drop --when "message starts_with GET /health" --name "Drop health checks"',
      'loglane datasets rules add api --action sample --rate 10 --when "level is debug"',
      "loglane datasets rules add api --action remove --key password --key token",
    ],
    async execute(ctx, args) {
      const client = ctx.client();
      const file = str(args, "file");
      const rule = file
        ? await readJsonObject(ctx, file)
        : defined({
            name: str(args, "name") ?? "",
            enabled: !args.flags.disabled,
            action: oneOf(str(args, "action"), RULE_ACTIONS, "--action"),
            when: list(args, "when").map(parseCondition),
            rate: num(args, "rate"),
            keys: list(args, "key").length ? list(args, "key") : undefined,
            pattern: str(args, "pattern"),
          });
      if (!rule.action) throw new CLIError("Missing --action", ExitCode.USAGE, `Use one of: ${RULE_ACTIONS.join(", ")}`);
      const d = await client.get<Dataset>(await datasetPath(ctx, args));
      const updated = await patchVersioned<Dataset>(client, await datasetPath(ctx, args), { rules: [...d.rules, rule] }, d);
      ctx.done(updated, `Added a ${String(rule.action)} rule to ${updated.slug} (${updated.rules.length} rules)`);
    },
  },
  {
    name: "datasets rules remove",
    auth: "api",
    description: "Remove a rule by id or position (#)",
    positional: [
      { name: "slug", description: "Dataset slug" },
      { name: "rule", description: "Rule id, or its # from `rules list`" },
    ],
    options: [YES_OPTION],
    examples: ["loglane datasets rules remove web 0", "loglane datasets rules remove web rul_…"],
    async execute(ctx, args) {
      const client = ctx.client();
      const target = positional(args, 1, "rule");
      const d = await client.get<Dataset>(await datasetPath(ctx, args));
      const index = /^\d+$/.test(target) && !d.rules.some((r) => r.id === target) ? Number(target) : d.rules.findIndex((r) => r.id === target);
      if (index < 0 || index >= d.rules.length) throw new CLIError(`No rule ${target} on ${d.slug}`, ExitCode.USAGE, `See them with: loglane datasets rules list ${d.slug}`);
      await confirm(ctx, args, `Remove rule ${target} from ${d.slug}?`);
      const updated = await patchVersioned<Dataset>(client, await datasetPath(ctx, args), { rules: d.rules.filter((_, i) => i !== index) }, d);
      ctx.done(updated, `Removed rule ${target} from ${updated.slug}`);
    },
  },
  {
    name: "datasets rules set",
    auth: "api",
    description: "Replace all of a dataset's rules with a JSON array",
    positional: [{ name: "slug", description: "Dataset slug" }],
    options: [{ flag: "--file <path|->", description: "JSON array of rules (or an object with `rules`)" }],
    examples: ["loglane datasets rules set web --file rules.json", "echo '[]' | loglane datasets rules set web --file -"],
    async execute(ctx, args) {
      const file = str(args, "file");
      if (!file) throw new CLIError("Missing --file", ExitCode.USAGE);
      const input = await readJsonSource(ctx, file);
      const rules = Array.isArray(input) ? input : (input as { rules?: unknown })?.rules;
      if (!Array.isArray(rules)) throw new CLIError("The file must hold a JSON array of rules", ExitCode.USAGE);
      const updated = await patchVersioned<Dataset>(ctx.client(), await datasetPath(ctx, args), { rules });
      ctx.done(updated, `${updated.slug} now has ${updated.rules.length} rules`);
    },
  },
];

export const datasetCommands = commands;

import { type Args, bool, list, num, positional, str } from "../args";
import type { Command } from "../command";
import type { Context } from "../context";
import { CLIError, ExitCode } from "../errors";
import { parseTime, rangeFromFlags } from "../time";
import { confirm, defined, parseJson, patchVersioned, TIME_OPTIONS, timeFlags, YES_OPTION } from "./helpers";

type Marker = {
  id: string;
  name: string;
  description: string | null;
  type: string | null;
  url: string | null;
  service: string | null;
  startTime: number;
  endTime: number | null;
  metadata: Record<string, unknown> | null;
  environment: string | null;
  release: string | null;
  repository: string | null;
  commit: string | null;
  ref: string | null;
  author: string | null;
  source: string | null;
  status: string | null;
  tags: string[];
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  version: number;
};

type Env = Record<string, string | undefined>;

export const MARKER_STATUSES = ["in_progress", "succeeded", "failed", "rolled_back"] as const;

export type CiContext = {
  /** The CI's name, sent as the marker's `source`. */
  source: string;
  /** A link to the run (or the deployment, on Vercel), the marker's `url` when none is given. */
  url?: string;
  environment?: string;
  repository?: string;
  commit?: string;
  ref?: string;
  author?: string;
  /** What the run knows that has no field of its own, e.g. the workflow's name. */
  metadata: Record<string, string>;
};

/** `git@host:owner/repo.git` and `https://host/owner/repo.git` as a browsable https URL. */
export function repositoryUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?\/?$/.exec(raw);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  return raw.replace(/\.git\/?$/, "");
}

const nonEmpty = (value: string | undefined): string | undefined => (value?.trim() ? value.trim() : undefined);
const joined = (...parts: Array<string | undefined>): string | undefined => (parts.every((part) => nonEmpty(part)) ? parts.join("/") : undefined);

const CI_FIELDS = ["url", "environment", "repository", "commit", "ref", "author"] as const;

// Blank variables (a CI that sets VERCEL_ENV="" say) count as unset.
function ci(fields: { source: string; metadata?: Record<string, string | undefined> } & { [K in (typeof CI_FIELDS)[number]]?: string }): CiContext {
  const out: CiContext = { source: fields.source, metadata: {} };
  for (const key of CI_FIELDS) {
    const value = nonEmpty(fields[key]);
    if (value) out[key] = value;
  }
  for (const [key, value] of Object.entries(fields.metadata ?? {})) if (nonEmpty(value)) out.metadata[key] = value as string;
  return out;
}

/**
 * What a CI run can tell about itself: which CI it is, a link to the run, and the commit, branch,
 * repository and actor, for markers made from a pipeline. Null outside a known CI. A repository on
 * github.com is owner/repo (the console builds commit and compare links from it); elsewhere it is a URL.
 */
export function ciContext(env: Env): CiContext | null {
  if (env.GITHUB_ACTIONS) {
    const server = (env.GITHUB_SERVER_URL ?? "https://github.com").replace(/\/$/, "");
    const repo = nonEmpty(env.GITHUB_REPOSITORY);
    return ci({
      source: "github-actions",
      url: repo && env.GITHUB_RUN_ID ? `${server}/${repo}/actions/runs/${env.GITHUB_RUN_ID}` : undefined,
      repository: repo && server !== "https://github.com" ? `${server}/${repo}` : repo,
      commit: env.GITHUB_SHA,
      ref: env.GITHUB_REF_NAME,
      author: env.GITHUB_ACTOR,
      metadata: { workflow: env.GITHUB_WORKFLOW },
    });
  }
  if (env.GITLAB_CI) {
    return ci({
      source: "gitlab",
      url: env.CI_PIPELINE_URL ?? env.CI_JOB_URL,
      environment: env.CI_ENVIRONMENT_NAME,
      repository: env.CI_PROJECT_URL ?? env.CI_PROJECT_PATH,
      commit: env.CI_COMMIT_SHA,
      ref: env.CI_COMMIT_REF_NAME,
      author: env.GITLAB_USER_LOGIN,
    });
  }
  if (env.CIRCLECI) {
    return ci({
      source: "circleci",
      url: env.CIRCLE_BUILD_URL,
      repository: repositoryUrl(env.CIRCLE_REPOSITORY_URL) ?? joined(env.CIRCLE_PROJECT_USERNAME, env.CIRCLE_PROJECT_REPONAME),
      commit: env.CIRCLE_SHA1,
      ref: env.CIRCLE_TAG ?? env.CIRCLE_BRANCH,
      author: env.CIRCLE_USERNAME,
    });
  }
  if (env.BUILDKITE) {
    return ci({
      source: "buildkite",
      url: env.BUILDKITE_BUILD_URL,
      repository: repositoryUrl(env.BUILDKITE_REPO),
      commit: env.BUILDKITE_COMMIT,
      ref: nonEmpty(env.BUILDKITE_TAG) ?? env.BUILDKITE_BRANCH,
      author: env.BUILDKITE_BUILD_CREATOR ?? env.BUILDKITE_BUILD_AUTHOR,
      metadata: { pipeline: env.BUILDKITE_PIPELINE_SLUG },
    });
  }
  if (env.VERCEL) {
    const repo = joined(env.VERCEL_GIT_REPO_OWNER, env.VERCEL_GIT_REPO_SLUG);
    const host = { gitlab: "https://gitlab.com", bitbucket: "https://bitbucket.org" }[env.VERCEL_GIT_PROVIDER ?? ""];
    return ci({
      source: "vercel",
      url: env.VERCEL_URL ? `https://${env.VERCEL_URL}` : undefined,
      environment: env.VERCEL_ENV,
      repository: repo && host ? `${host}/${repo}` : repo,
      commit: env.VERCEL_GIT_COMMIT_SHA,
      ref: env.VERCEL_GIT_COMMIT_REF,
      author: env.VERCEL_GIT_COMMIT_AUTHOR_LOGIN,
    });
  }
  return null;
}

/**
 * Fills what the flags left out from the CI run: the link, the release fields, and extra metadata
 * (flags win, key by key). `source` is the CI's name, or "cli" outside CI.
 */
export function withCiDefaults(body: Record<string, unknown>, context: CiContext | null): Record<string, unknown> {
  const out = { ...body };
  if (!context) {
    out.source ??= "cli";
    return out;
  }
  if (!out.url && context.url) out.url = context.url;
  for (const key of ["environment", "repository", "commit", "ref", "author", "source"] as const) {
    if (out[key] === undefined && context[key] !== undefined) out[key] = context[key];
  }
  if (Object.keys(context.metadata).length) out.metadata = { ...context.metadata, ...((out.metadata as Record<string, unknown> | undefined) ?? {}) };
  return out;
}

/** --meta key=value pairs and --metadata JSON, merged. */
export function metadataFrom(json: string | undefined, pairs: string[]): Record<string, unknown> | undefined {
  const base = json ? parseJson(json, "--metadata") : {};
  if (typeof base !== "object" || base === null || Array.isArray(base)) throw new CLIError("--metadata must be a JSON object", ExitCode.USAGE);
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq <= 0) throw new CLIError(`Invalid --meta "${pair}"`, ExitCode.USAGE, "Use key=value");
    out[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return Object.keys(out).length ? out : undefined;
}

const FIELD_OPTIONS = [
  { flag: "--name <name>", description: "What happened, e.g. 'deploy v1.2'" },
  { flag: "--description <text>", description: "Longer description" },
  { flag: "--type <type>", description: "deployment | release | incident | config | custom (or any short word)" },
  { flag: "--service <name>", description: "The service it applies to" },
  { flag: "--url <url>", description: "The marker's link, e.g. the CI run or PR (in CI, defaults to the run). The Loglane origin then comes from LOGLANE_URL or the profile" },
  { flag: "--link <url>", description: "Same as --url" },
  { flag: "--start <time>", description: "When it started (default now): ISO date, epoch ms, or a duration ago" },
  { flag: "--end <time>", description: "When it ended, for a range" },
  { flag: "--environment <name>", description: "Where it happened, e.g. production or staging (Vercel: VERCEL_ENV, GitLab: CI_ENVIRONMENT_NAME)" },
  { flag: "--release <version>", description: "The release or version deployed, e.g. v1.4.2" },
  { flag: "--version <version>", description: "Same as --release" },
  { flag: "--repository <repo>", description: "owner/repo or the repository URL (in CI, defaults to the run's repository)" },
  { flag: "--commit <sha>", description: "The commit deployed (in CI, defaults to the run's commit)" },
  { flag: "--ref <ref>", description: "The branch or tag deployed (in CI, defaults to the run's)" },
  { flag: "--author <name>", description: "Who triggered it (in CI, defaults to the run's actor)" },
  { flag: "--source <name>", description: "What created it (default: the CI's name, e.g. github-actions, or cli)" },
  { flag: "--status <status>", description: "in_progress | succeeded | failed | rolled_back" },
  { flag: "--tag <tag>", description: "A label (repeatable)", type: "array" as const },
  { flag: "--metadata <json>", description: "Extra fields as a JSON object" },
  { flag: "--meta <key=value>", description: "One extra field (repeatable)", type: "array" as const },
];

function statusFrom(args: Args): string | undefined {
  const status = str(args, "status");
  if (status !== undefined && !(MARKER_STATUSES as readonly string[]).includes(status)) {
    throw new CLIError(`Invalid --status "${status}"`, ExitCode.USAGE, `Use one of ${MARKER_STATUSES.join(", ")}`);
  }
  return status;
}

function fields(ctx: Context, args: Args) {
  const now = ctx.now();
  const start = str(args, "start");
  const end = str(args, "end");
  const tags = list(args, "tag");
  return defined({
    name: str(args, "name"),
    description: str(args, "description"),
    type: str(args, "type"),
    service: str(args, "service"),
    url: str(args, "url") ?? str(args, "link"),
    startTime: start ? parseTime(start, now, "--start") : undefined,
    endTime: end ? parseTime(end, now, "--end") : undefined,
    metadata: metadataFrom(str(args, "metadata"), list(args, "meta")),
    environment: str(args, "environment"),
    release: str(args, "release") ?? str(args, "version"),
    repository: str(args, "repository"),
    commit: str(args, "commit"),
    ref: str(args, "ref"),
    author: str(args, "author"),
    source: str(args, "source"),
    status: statusFrom(args),
    tags: tags.length ? tags : undefined,
  });
}

const markerPath = (ctx: Context, args: Args) => ctx.wsPath("markers", positional(args, 0, "id"));

export const markerCommands: Command[] = [
  {
    name: "markers list",
    auth: "api",
    description: "List markers in a window, newest first",
    options: [
      ...TIME_OPTIONS.map((o) => (o.flag.startsWith("--last") ? { ...o, description: "Window ending now (default 7d)" } : o)),
      { flag: "--service <name>", description: "Only this service" },
      { flag: "--type <type>", description: "Only this type" },
      { flag: "--environment <name>", description: "Only this environment" },
      { flag: "--status <status>", description: "Only this status: in_progress | succeeded | failed | rolled_back" },
      { flag: "--source <name>", description: "Only this source, e.g. github-actions" },
      { flag: "--limit <n>", description: "Max markers", type: "number" },
    ],
    examples: ["loglane markers list", "loglane markers list --type deployment --service api --last 30d"],
    async execute(ctx, args) {
      const range = rangeFromFlags(timeFlags(args), ctx.now(), 7 * 86_400_000);
      const window = range.kind === "relative" ? { last: range.ms } : { from: range.from, to: range.to };
      const data = await ctx.client().get<{ markers: Marker[] }>(await ctx.wsPath("markers"), {
        ...window,
        service: str(args, "service"),
        type: str(args, "type"),
        environment: str(args, "environment"),
        status: statusFrom(args),
        source: str(args, "source"),
        limit: num(args, "limit"),
      });
      ctx.table(
        data,
        data.markers,
        [
          { header: "ID", value: (m) => m.id },
          { header: "Start", key: "startTime", value: (m) => m.startTime },
          { header: "End", key: "endTime", value: (m) => m.endTime },
          { header: "Type", value: (m) => m.type },
          { header: "Service", value: (m) => m.service, max: 20 },
          { header: "Env", value: (m) => m.environment, max: 12 },
          { header: "Status", value: (m) => m.status },
          { header: "Name", value: (m) => m.name, max: 50 },
          { header: "By", value: (m) => m.createdBy, max: 20 },
        ],
        "No markers in that window. Add one with `loglane markers create --name …`.",
      );
    },
  },
  {
    name: "markers get",
    auth: "api",
    description: "Show a marker",
    positional: [{ name: "id", description: "Marker id" }],
    examples: ["loglane markers get mrk_…"],
    async execute(ctx, args) {
      const data = await ctx.client().get<{ marker?: Marker } & Partial<Marker>>(await markerPath(ctx, args));
      ctx.show(data, (data.marker ?? data) as Record<string, unknown>);
    },
  },
  {
    name: "markers create",
    auth: "api",
    description: "Add a marker, e.g. from CI after a deploy (only LOGLANE_URL and LOGLANE_API_KEY needed)",
    options: [
      ...FIELD_OPTIONS,
      {
        flag: "--no-ci",
        description: "Don't fill the link, commit, ref, repository, author and source from the CI run (GitHub Actions, GitLab CI, CircleCI, Buildkite, Vercel)",
        type: "boolean",
      },
    ],
    examples: [
      'loglane markers create --name "deploy v1.2" --type deployment --service api --environment production --release v1.2 --status succeeded',
      'LOGLANE_URL=https://loglane.example.com LOGLANE_API_KEY=llk_… loglane markers create --name "deploy $GITHUB_SHA" --type deployment --service api',
      'loglane markers create --name "Postgres failover" --type incident --start 2h --end 1h',
    ],
    async execute(ctx, args) {
      const flags: Record<string, unknown> = fields(ctx, args);
      if (!flags.name) throw new CLIError("Missing --name", ExitCode.USAGE);
      const body = withCiDefaults(flags, bool(args, "noCi") ? null : ciContext(ctx.env));
      const data = await ctx.client().post<{ marker: Marker }>(await ctx.wsPath("markers"), body);
      const marker = data.marker ?? (data as unknown as Marker);
      ctx.done(data, `Added marker ${marker.name} (${marker.id})`);
    },
  },
  {
    name: "markers update",
    auth: "api",
    description: "Change a marker, e.g. set its end time when a rollout finishes",
    positional: [{ name: "id", description: "Marker id" }],
    options: FIELD_OPTIONS,
    examples: ["loglane markers update mrk_… --end now --status succeeded", "loglane markers update mrk_… --status rolled_back"],
    async execute(ctx, args) {
      const client = ctx.client();
      const path = await markerPath(ctx, args);
      const current = await client.get<{ marker?: Marker } & Partial<Marker>>(path);
      const data = await patchVersioned<{ marker: Marker }>(client, path, fields(ctx, args), current.marker ?? current);
      const marker = data.marker ?? (data as unknown as Marker);
      ctx.done(data, `Updated ${marker.name} (version ${marker.version})`);
    },
  },
  {
    name: "markers delete",
    auth: "api",
    description: "Delete a marker",
    positional: [{ name: "id", description: "Marker id" }],
    options: [YES_OPTION],
    examples: ["loglane markers delete mrk_… --yes"],
    async execute(ctx, args) {
      const id = positional(args, 0, "id");
      await confirm(ctx, args, `Delete marker ${id}?`);
      ctx.done(await ctx.client().delete(await markerPath(ctx, args)), `Deleted ${id}`);
    },
  },
];

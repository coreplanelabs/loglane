import * as p from "@clack/prompts";
import { bool, str } from "../args";
import type { Command } from "../command";
import { enc } from "../client";
import { type Context, findWorkspace, type WorkspaceRef } from "../context";
import { pollForKey, startDeviceSession } from "../device-flow";
import { ApiError, CLIError, ExitCode } from "../errors";
import { formatRelative } from "../output";
import { forgetKey, maskKey, normalizeUrl, saveProfile } from "../profiles";

type Settings = {
  domain?: string;
  auth?: { method?: string; user?: { id?: string; email?: string; name?: string | null } };
  member?: { position?: string; scopes?: string[] };
  lastIngestedAt?: number | null;
  retention?: { days?: number };
  counts?: Record<string, number>;
  endpoints?: Record<string, string | null>;
};

async function loginUrl(ctx: Context): Promise<string> {
  const url = ctx.settings.resolved.url;
  if (url) return url;
  if (!ctx.interactive) throw new CLIError("No Loglane URL", ExitCode.USAGE, "Pass --url https://loglane.example.com, or set LOGLANE_URL");
  const answer = await p.text({ message: "Loglane URL (the web app origin)", placeholder: "https://loglane.example.com" });
  if (p.isCancel(answer)) throw new CLIError("Cancelled", ExitCode.GENERAL);
  return normalizeUrl(String(answer));
}

/** A cheap authenticated read in the key's workspace that proves the key works there. */
async function verifyKey(ctx: Context, url: string, apiKey: string, workspaceId: string): Promise<Settings> {
  return ctx.clientFor(url, apiKey).get<Settings>(`/api/v1/settings/${enc(workspaceId)}`);
}

function saveKey(ctx: Context, url: string, key: { apiKey: string; keyId?: string; name?: string }, workspace: WorkspaceRef): void {
  const file = ctx.readConfig();
  const profile = {
    url,
    apiKey: key.apiKey,
    ...(key.keyId ? { keyId: key.keyId } : {}),
    ...(key.name ? { name: key.name } : {}),
    workspaceId: workspace.id,
    ...(workspace.slug ? { workspaceSlug: workspace.slug } : {}),
    ...(workspace.name ? { workspaceName: workspace.name } : {}),
  };
  ctx.writeConfig(saveProfile(file, ctx.settings.resolved.profileName, profile));
}

const workspaceLabel = (w: WorkspaceRef) => (w.name && w.slug ? `${w.name} (${w.slug})` : (w.slug ?? w.id));

const login: Command = {
  name: "login",
  description: "Log in with the browser: approve a code, pick a workspace, and the CLI saves a new API key for it",
  options: [
    { flag: "--name <name>", description: "Name for the new key (default: loglane-cli on <hostname>)" },
    { flag: "--no-browser", description: "Print the link instead of opening a browser", type: "boolean" },
  ],
  examples: [
    "loglane login --url https://loglane.example.com",
    "loglane login --url http://localhost:3000 --no-browser",
    "loglane login --url https://loglane.example.com --api-key llk_…   (no browser; use a key made in Settings → API keys)",
    "loglane login --profile staging --url https://staging.loglane.example.com",
  ],
  async execute(ctx, args) {
    const url = await loginUrl(ctx);
    const given = ctx.settings.flags.apiKey;
    if (given) {
      if (!given.startsWith("llk_")) throw new CLIError("That is not a Loglane API key", ExitCode.USAGE, "API keys start with llk_");
      // A key belongs to one workspace: ask it which (or check the one named with --workspace).
      const workspace = await findWorkspace(ctx.clientFor(url, given), ctx.settings.resolved.workspace);
      const settings = await verifyKey(ctx, url, given, workspace.id);
      saveKey(ctx, url, { apiKey: given }, workspace);
      const who = settings.auth?.user?.email;
      ctx.done(
        { url, profile: ctx.settings.resolved.profileName, workspace, user: settings.auth?.user ?? null, position: settings.member?.position ?? null },
        `Logged in to ${url}${who ? ` as ${who}` : ""} in workspace ${workspaceLabel(workspace)}`,
      );
      return;
    }

    const client = ctx.clientFor(url);
    const clientName = str(args, "name") ?? `loglane-cli on ${ctx.deps.hostname}`;
    const session = await startDeviceSession(client, clientName);
    ctx.note(`\nOpen ${ctx.s.cyan(session.verificationUrl)}\nand confirm the code ${ctx.s.bold(session.userCode)}\n`);
    if (!bool(args, "noBrowser") && ctx.interactive) {
      if (!ctx.deps.openBrowser(session.verificationUrl)) ctx.note(ctx.s.dim("Could not open a browser; open the link above."));
    }
    ctx.note(ctx.s.dim("Waiting for approval…"));
    const key = await pollForKey({ client, session, now: () => ctx.now(), sleep: ctx.deps.sleep });
    // The approval names the workspace the key was made in; ask the key itself when the server did not say.
    const workspace: WorkspaceRef = key.workspaceId
      ? { id: key.workspaceId, slug: key.workspaceSlug, name: key.workspaceName }
      : await findWorkspace(ctx.clientFor(url, key.apiKey));
    saveKey(ctx, url, key, workspace);

    let verified = true;
    try {
      await verifyKey(ctx, url, key.apiKey, workspace.id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw new CLIError("The server issued a key it then refused", ExitCode.AUTH, "Run `loglane login` again");
      verified = false;
      ctx.note(ctx.s.yellow(`Saved the key, but could not check it: ${error instanceof Error ? error.message : String(error)}`));
    }
    ctx.done(
      { url, profile: ctx.settings.resolved.profileName, keyId: key.keyId, name: key.name, workspace, verified },
      `Logged in to ${url} as key ${key.name || key.keyId} in workspace ${workspaceLabel(workspace)}`,
    );
  },
};

const logout: Command = {
  name: "logout",
  description: "Forget the saved API key (revoke it in Settings → API keys)",
  examples: ["loglane logout", "loglane logout --profile staging"],
  async execute(ctx) {
    const name = ctx.settings.resolved.profileName;
    const { file, forgotten } = forgetKey(ctx.readConfig(), name);
    if (!forgotten) {
      ctx.done({ profile: name, forgotten: false }, `No saved key in profile ${name}.`);
      return;
    }
    ctx.writeConfig(file);
    const where = forgotten.url ? `${forgotten.url}${forgotten.workspaceSlug ? `/${forgotten.workspaceSlug}` : ""}/settings/api-keys` : "the web app";
    ctx.done(
      { profile: name, forgotten: true, keyId: forgotten.keyId ?? null, name: forgotten.name ?? null, workspaceId: forgotten.workspaceId ?? null },
      `Forgot key ${forgotten.name || forgotten.keyId || maskKey(forgotten.apiKey ?? "")} for ${forgotten.url ?? `profile ${name}`}.\nThe key still works until you revoke it in Settings → API keys (${where}).`,
    );
  },
};

async function identity(ctx: Context, withHealth: boolean) {
  const { profileName, url, apiKey, keySource, profile } = ctx.settings.resolved;
  const info: Record<string, unknown> = { profile: profileName, url: url ?? null, keySource: keySource ?? null, key: apiKey ? maskKey(apiKey) : null };
  if (withHealth && url) {
    const health = await ctx
      .clientFor(url)
      .raw({ path: "/api/health", noAuth: true })
      .catch((error: unknown) => ({ ok: false, status: 0, body: error instanceof Error ? error.message : String(error) }));
    info.reachable = health.ok;
  }
  if (!url || !apiKey) return { info, settings: null as Settings | null };
  try {
    const workspace = await ctx.workspace();
    const settings = await verifyKey(ctx, url, apiKey, workspace.id);
    info.keyName = (keySource === "profile" ? profile.name : undefined) ?? null;
    info.keyId = (keySource === "profile" ? profile.keyId : undefined) ?? null;
    info.workspace = ctx.json ? workspace : workspaceLabel(workspace);
    if (ctx.json) info.workspaceId = workspace.id;
    info.user = settings.auth?.user?.email ?? null;
    info.position = settings.member?.position ?? null;
    info.authenticated = true;
    return { info, settings };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    info.authenticated = false;
    info.error = error.message;
    return { info, settings: null };
  }
}

function hintFor(info: Record<string, unknown>): string | null {
  if (!info.url) return "Run `loglane login --url https://loglane.example.com`.";
  if (!info.key) return "Not logged in. Run `loglane login`.";
  if (info.authenticated === false) return "The key was refused. Run `loglane login` again.";
  return null;
}

const whoami: Command = {
  name: "whoami",
  description: "Show the deployment, workspace, profile and API key in use",
  examples: ["loglane whoami", "loglane whoami --json"],
  async execute(ctx) {
    const { info } = await identity(ctx, false);
    ctx.show(info);
    const hint = hintFor(info);
    if (hint && !ctx.json) ctx.note(ctx.s.dim(hint));
    if (info.authenticated === false) ctx.exitCode = ExitCode.AUTH;
  },
};

const status: Command = {
  name: "status",
  description: "Check the deployment answers, the key works in its workspace, and data is arriving",
  examples: ["loglane status"],
  async execute(ctx) {
    const { info, settings } = await identity(ctx, true);
    if (settings) {
      info.lastIngestedAt = settings.lastIngestedAt ?? null;
      if (!ctx.json && settings.lastIngestedAt) info.lastIngested = formatRelative(settings.lastIngestedAt, ctx.now());
      info.retentionDays = settings.retention?.days ?? null;
      info.endpoints = settings.endpoints ?? null;
    }
    ctx.show(info);
    const hint = hintFor(info);
    if (hint && !ctx.json) ctx.note(ctx.s.dim(hint));
    if (info.reachable === false) ctx.exitCode = ExitCode.NETWORK;
    else if (info.authenticated === false) ctx.exitCode = ExitCode.AUTH;
  },
};

type Membership = { id: string; slug: string; name: string; position: string; createdAt: number };

const workspaces: Command = {
  name: "workspaces list",
  auth: "api",
  description: "List the workspaces the key reaches (an API key reaches only its own)",
  examples: ["loglane workspaces", "loglane workspaces list --json"],
  async execute(ctx) {
    const data = await ctx.client().get<{ workspaces: Membership[] }>("/api/v1/workspaces");
    const current = await ctx.workspace().then(
      (w) => w.id,
      () => null,
    );
    ctx.table(
      data,
      data.workspaces,
      [
        { header: "", value: (w) => (w.id === current ? "*" : "") },
        { header: "ID", value: (w) => w.id },
        { header: "Slug", value: (w) => w.slug },
        { header: "Name", value: (w) => w.name, max: 40 },
        { header: "Position", value: (w) => w.position },
      ],
      "No workspaces.",
    );
  },
};

export const accountCommands: Command[] = [login, logout, whoami, status, workspaces];

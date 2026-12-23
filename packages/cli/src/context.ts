import { ApiClient, enc, type FetchLike } from "./client";
import { ApiError, CLIError, ExitCode } from "./errors";
import { type Column, plain, renderKeyValue, renderTable, type Styles, styles } from "./output";
import { type ConfigFile, readConfigFile, type ResolvedProfile, writeConfigFile } from "./profiles";

export interface Writer {
  write(text: string): void;
}

/** Everything a command touches outside itself, so tests can swap it. */
export interface Deps {
  env: Record<string, string | undefined>;
  home: string;
  hostname: string;
  version: string;
  fetch: FetchLike;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  stdout: Writer;
  stderr: Writer;
  stdoutTTY: boolean;
  stdinTTY: boolean;
  readStdin: () => Promise<string>;
  readFile: (path: string) => string;
  openBrowser: (url: string) => boolean;
  /** Reports a finished command to the deployment (a cli.command_received internal event). Only the real CLI
   * sets it, so tests see exactly the requests their commands make. */
  reportCommand?: (ctx: Context, report: CommandReport) => Promise<void>;
}

export interface CommandReport {
  command: string;
  flags: string[];
  ok: boolean;
  durationMs: number;
}

export interface Settings {
  output: "text" | "json";
  color: boolean;
  verbose: boolean;
  timeoutMs: number;
  configPath: string;
  resolved: ResolvedProfile;
  flags: { url?: string; profile?: string; apiKey?: string; workspace?: string };
}

/** The workspace commands act in. */
export interface WorkspaceRef {
  id: string;
  slug?: string;
  name?: string;
}

type ApiWorkspace = { id: string; slug: string; name: string };

const WORKSPACE_ID = /^ws_[A-Za-z0-9]+$/;

export class Context {
  readonly s: Styles;
  /** A command that finished but failed (a refused key in whoami) sets this rather than throwing. */
  exitCode = 0;
  private resolvedWorkspace?: Promise<WorkspaceRef>;

  constructor(
    readonly deps: Deps,
    readonly settings: Settings,
  ) {
    this.s = styles(settings.color);
  }

  get json(): boolean {
    return this.settings.output === "json";
  }

  get env() {
    return this.deps.env;
  }

  now(): number {
    return this.deps.now();
  }

  get interactive(): boolean {
    return this.deps.stdinTTY && this.deps.stdoutTTY && !this.deps.env.CI;
  }

  // ---------- API ----------

  requireUrl(): string {
    const url = this.settings.resolved.url;
    if (!url) {
      throw new CLIError("No Loglane URL set", ExitCode.USAGE, "Run `loglane login --url https://loglane.example.com`, or pass --url, or set LOGLANE_URL");
    }
    return url;
  }

  /** A client for the configured deployment, with its API key. */
  client(): ApiClient {
    const url = this.requireUrl();
    const apiKey = this.settings.resolved.apiKey;
    if (!apiKey) throw new CLIError("Not logged in", ExitCode.AUTH, `Run \`loglane login\`, or set LOGLANE_API_KEY=llk_… for ${url}`);
    return this.clientFor(url, apiKey);
  }

  clientFor(url: string, apiKey?: string): ApiClient {
    return new ApiClient({
      url,
      apiKey,
      fetch: this.deps.fetch,
      timeoutMs: this.settings.timeoutMs,
      userAgent: `loglane-cli/${this.deps.version}`,
      log: this.settings.verbose ? (line) => this.deps.stderr.write(`${this.s.dim(line)}\n`) : undefined,
    });
  }

  // ---------- workspace ----------

  /**
   * The workspace every API call names in its path. --workspace or LOGLANE_WORKSPACE (an id, or a slug looked up
   * with GET /api/v1/workspaces/by-slug/{slug}), else the one saved with the key at login, else the key's own
   * (an API key lists only its own workspace).
   */
  workspace(): Promise<WorkspaceRef> {
    this.resolvedWorkspace ??= this.resolveWorkspace();
    return this.resolvedWorkspace;
  }

  private resolveWorkspace(): Promise<WorkspaceRef> {
    const { workspace: chosen, profile } = this.settings.resolved;
    const saved = profile.workspaceId ? { id: profile.workspaceId, slug: profile.workspaceSlug, name: profile.workspaceName } : null;
    if (chosen && WORKSPACE_ID.test(chosen)) return Promise.resolve(saved?.id === chosen ? saved : { id: chosen });
    if (chosen && saved?.slug === chosen.toLowerCase()) return Promise.resolve(saved);
    return findWorkspace(this.client(), chosen);
  }

  /** The workspace already worked out for this command, or the one saved at login; never looked up. */
  knownWorkspaceId(): string | null {
    return this.settings.resolved.profile.workspaceId ?? null;
  }

  /** Whether this command could talk to a deployment: a URL and an API key are configured. */
  canReport(): boolean {
    return Boolean(this.settings.resolved.url && this.settings.resolved.apiKey);
  }

  /** `/api/v1/<resource>/<workspaceId>/<segments…>`, each segment URL-encoded. */
  async wsPath(resource: string, ...segments: string[]): Promise<string> {
    const { id } = await this.workspace();
    return [`/api/v1/${resource}`, enc(id), ...segments.map(enc)].join("/");
  }

  /** A page of the web app inside the workspace, e.g. `/dashboards/dsh_1` → `<origin>/<slug>/dashboards/dsh_1`. */
  async appUrl(path: string): Promise<string> {
    const workspace = await this.workspace();
    const slug = workspace.slug ?? (await this.client().get<ApiWorkspace>(`/api/v1/workspaces/${enc(workspace.id)}`)).slug;
    return `${this.requireUrl()}/${slug}${path}`;
  }

  // ---------- config file ----------

  readConfig(): ConfigFile {
    return readConfigFile(this.settings.configPath);
  }

  writeConfig(file: ConfigFile): void {
    writeConfigFile(this.settings.configPath, file);
  }

  // ---------- output ----------

  out(text: string): void {
    this.deps.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
  }

  /** Progress and notes go to stderr, so stdout stays pure data. */
  note(text: string): void {
    this.deps.stderr.write(text.endsWith("\n") ? text : `${text}\n`);
  }

  printJson(data: unknown): void {
    // JSON.stringify leaves DEL and the C1 control characters raw, and a terminal can act on them.
    this.out(JSON.stringify(data, null, 2).replace(/(?!\n)\p{Cc}/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`));
  }

  /** JSON as-is, or whatever the text renderer makes of it. */
  print(data: unknown, text: () => string): void {
    if (this.json) this.printJson(data);
    else this.out(text());
  }

  table<T>(data: unknown, rows: T[], columns: Array<Column<T>>, empty: string): void {
    if (this.json) this.printJson(data);
    else if (rows.length === 0) this.note(empty);
    else this.out(renderTable(rows, columns, this.s));
  }

  show(data: unknown, record?: Record<string, unknown>): void {
    if (this.json) this.printJson(data);
    else this.out(renderKeyValue(record ?? (data as Record<string, unknown>), this.now()));
  }

  /** A one-line confirmation in text mode, the response in JSON mode. */
  done(data: unknown, message: string): void {
    if (this.json) this.printJson(data);
    else this.out(plain(message));
  }
}

/** A workspace by id or slug, or with neither the key's own: an API key lists only its own workspace. */
export async function findWorkspace(client: ApiClient, chosen?: string): Promise<WorkspaceRef> {
  if (chosen && WORKSPACE_ID.test(chosen)) {
    const found = await client.get<ApiWorkspace>(`/api/v1/workspaces/${enc(chosen)}`);
    return { id: found.id, slug: found.slug, name: found.name };
  }
  if (chosen) {
    try {
      const found = await client.get<ApiWorkspace>(`/api/v1/workspaces/by-slug/${enc(chosen.toLowerCase())}`);
      return { id: found.id, slug: found.slug, name: found.name };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        throw new CLIError(`No workspace "${chosen}"`, ExitCode.USAGE, "An API key only reaches its own workspace. Run `loglane workspaces` to see it.");
      }
      throw error;
    }
  }
  const { workspaces } = await client.get<{ workspaces: ApiWorkspace[] }>("/api/v1/workspaces");
  const [only] = workspaces;
  if (!only) throw new CLIError("This key belongs to no workspace", ExitCode.AUTH, "Run `loglane login` again");
  if (workspaces.length > 1) {
    throw new CLIError("Pick a workspace", ExitCode.USAGE, `Pass --workspace <id|slug>, or set LOGLANE_WORKSPACE: ${workspaces.map((w) => w.slug).join(", ")}`);
  }
  return { id: only.id, slug: only.slug, name: only.name };
}

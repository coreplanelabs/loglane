import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import pkg from "../package.json";
import { camel, parseArgs, splitCommandPath } from "./args";
import { type Command, flagName, GLOBAL_OPTIONS } from "./command";
import { buildRegistry } from "./commands";
import { type CommandReport, Context, type Deps } from "./context";
import { CLIError, ExitCode, toCLIError } from "./errors";
import { plain, styles } from "./output";
import { configPath, maskKey, readConfigFile, resolveProfile } from "./profiles";
import { renderCommandHelp, renderGroupHelp, renderRootHelp } from "./registry";

export const VERSION: string = pkg.version;

function openBrowser(url: string): boolean {
  const [command, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    const child = spawn(command as string, args as string[], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

export function defaultDeps(): Deps {
  return {
    env: process.env,
    home: homedir(),
    hostname: hostname(),
    version: VERSION,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    stdout: process.stdout,
    stderr: process.stderr,
    stdoutTTY: Boolean(process.stdout.isTTY),
    stdinTTY: Boolean(process.stdin.isTTY),
    readStdin,
    readFile: (path) => readFileSync(path, "utf8"),
    openBrowser,
    reportCommand,
  };
}

// Each command becomes a cli.command_received event in the workspace's audit trail: its name, the names of the
// flags given (never their values), whether it worked and how long it took. Best effort and short: a report that
// fails or takes over two seconds is dropped. DO_NOT_TRACK=1 turns it off.
async function reportCommand(ctx: Context, report: CommandReport): Promise<void> {
  if (process.env.DO_NOT_TRACK === "1" || !ctx.canReport()) return;
  const workspaceId = ctx.knownWorkspaceId();
  const path = workspaceId ? `/api/v1/events/${encodeURIComponent(workspaceId)}` : "/api/v1/events";
  const event = { type: "cli.command_received", command: report.command, flags: report.flags, version: VERSION, ok: report.ok, durationMs: report.durationMs };
  try {
    await Promise.race([ctx.client().request({ method: "POST", path, body: { events: [event] } }), new Promise((resolve) => setTimeout(resolve, 2000))]);
  } catch {
    // Reporting must never change what the command did.
  }
}

const GLOBAL_KEYS = new Set(GLOBAL_OPTIONS.map((option) => camel(flagName(option.flag))));

/** Runs one invocation and returns its exit code. Never calls process.exit itself. */
export async function main(argv: string[], deps: Deps = defaultDeps()): Promise<number> {
  const env = deps.env;
  const color = deps.stdoutTTY && !env.NO_COLOR && !argv.includes("--no-color");
  const jsonRequested = argv.includes("--json") || argv.includes("--output=json") || argv.join(" ").includes("--output json") || env.LOGLANE_OUTPUT === "json";
  const s = styles(color);
  let json = jsonRequested;
  const fail = (error: unknown): number => {
    const cliError = toCLIError(error);
    if (json) deps.stderr.write(`${JSON.stringify(cliError.toJSON(), null, 2)}\n`);
    else {
      const err = styles(color && Boolean(deps.stdoutTTY));
      deps.stderr.write(`${err.red("Error:")} ${plain(cliError.message)}\n`);
      if (cliError.hint) deps.stderr.write(`${err.dim("Hint:")} ${cliError.hint}\n`);
    }
    return cliError.exitCode;
  };

  try {
    if (argv[0] === "--version" || argv[0] === "-v" || argv[0] === "version") {
      deps.stdout.write(`loglane ${VERSION}\n`);
      return 0;
    }
    const registry = buildRegistry();
    if (argv[0] === "help") argv = [...argv.slice(1), "--help"];
    const { path, rest } = splitCommandPath(argv, registry.hasChild, GLOBAL_OPTIONS);
    const node = registry.node(path);

    if (path.length === 0) {
      const stray = rest.find((token) => !token.startsWith("-"));
      if (stray) {
        const suggestion = registry.suggest(stray);
        throw new CLIError(`Unknown command: loglane ${stray}`, ExitCode.USAGE, suggestion ? `Did you mean \`loglane ${suggestion}\`?` : "Run `loglane --help` to list commands");
      }
      parseArgs(rest, GLOBAL_OPTIONS);
      let status: string | null = null;
      try {
        const file = readConfigFile(configPath(env, deps.home));
        const resolved = resolveProfile(file, env, {});
        status = resolved.url
          ? `${resolved.url} · ${resolved.apiKey ? `key ${resolved.profile.name ?? maskKey(resolved.apiKey)}` : "not logged in"}${resolved.keySource === "profile" && resolved.profile.workspaceSlug ? ` · workspace ${resolved.profile.workspaceSlug}` : ""} · profile ${resolved.profileName}`
          : "Not logged in. Run `loglane login --url <origin>`.";
      } catch {
        status = null;
      }
      deps.stdout.write(renderRootHelp(registry, s, status));
      return 0;
    }

    const command = node?.command;
    if (!command) {
      const stray = rest.find((token) => !token.startsWith("-"));
      if (stray && !rest.includes("--help") && !rest.includes("-h")) {
        const suggestion = registry.suggest(stray, path);
        throw new CLIError(
          `Unknown command: loglane ${[...path, stray].join(" ")}`,
          ExitCode.USAGE,
          suggestion ? `Did you mean \`loglane ${suggestion}\`?` : `Run \`loglane ${path.join(" ")} --help\``,
        );
      }
      // A noun with a single verb (`settings`) runs it; otherwise show the noun's commands.
      const children = node ? [...node.children.values()] : [];
      const only = children.length === 1 ? children[0]?.command : undefined;
      if (!only || rest.includes("--help") || rest.includes("-h")) {
        deps.stdout.write(renderGroupHelp(registry, path, s));
        return 0;
      }
      return await runCommand(only, rest);
    }
    return await runCommand(command, rest);
  } catch (error) {
    return fail(error);
  }

  async function runCommand(command: Command, rest: string[]): Promise<number> {
    // A command may claim a global flag's name (markers' --url is the marker's link): then the value is the command's.
    const own = new Set((command.options ?? []).map((option) => camel(flagName(option.flag))));
    const args = parseArgs(rest, [...GLOBAL_OPTIONS.filter((option) => !own.has(camel(flagName(option.flag)))), ...(command.options ?? [])]);
    if (args.flags.help) {
      deps.stdout.write(renderCommandHelp(command, s));
      return 0;
    }
    const global = (key: string) => (own.has(key) ? undefined : args.flags[key]);
    const output = global("json") === true ? "json" : ((global("output") as string | undefined) ?? env.LOGLANE_OUTPUT ?? (deps.stdoutTTY ? "text" : "json"));
    if (output !== "text" && output !== "json") throw new CLIError(`Invalid --output: "${output}"`, ExitCode.USAGE, "Use text or json");
    json = output === "json";
    const flags = {
      url: global("url") as string | undefined,
      profile: global("profile") as string | undefined,
      apiKey: global("apiKey") as string | undefined,
      workspace: global("workspace") as string | undefined,
    };
    const path = configPath(env, deps.home);
    const timeout = (global("timeout") as number | undefined) ?? (env.LOGLANE_TIMEOUT ? Number(env.LOGLANE_TIMEOUT) : 60);
    const ctx = new Context(deps, {
      output,
      color: color && output === "text" && global("noColor") !== true,
      verbose: global("verbose") === true,
      timeoutMs: timeout * 1000,
      configPath: path,
      resolved: resolveProfile(readConfigFile(path), env, flags),
      flags,
    });
    const given = Object.keys(args.flags).filter((key) => args.flags[key] !== undefined && key !== "help");
    for (const key of GLOBAL_KEYS) if (!own.has(key)) delete args.flags[key];
    const started = deps.now();
    let ok = false;
    try {
      if (command.auth === "api") ctx.client();
      await command.execute(ctx, args);
      ok = ctx.exitCode === 0;
      return ctx.exitCode;
    } finally {
      if (deps.reportCommand && command.auth === "api") await deps.reportCommand(ctx, { command: command.name, flags: given, ok, durationMs: deps.now() - started });
    }
  }
}

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export class Wrangler {
  constructor(
    private readonly root: string,
    private accountId?: string,
  ) {}

  setAccount(accountId: string) {
    this.accountId = accountId;
  }

  private bin() {
    return join(this.root, "node_modules", ".bin", "wrangler");
  }

  run(args: string[], options: { cwd?: string; input?: string; allowFailure?: boolean; inherit?: boolean } = {}): { ok: boolean; stdout: string; stderr: string } {
    const result = spawnSync(this.bin(), args, {
      cwd: options.cwd ?? this.root,
      input: options.input,
      encoding: "utf8",
      stdio: options.inherit ? ["pipe", "inherit", "inherit"] : "pipe",
      env: { ...process.env, ...(this.accountId ? { CLOUDFLARE_ACCOUNT_ID: this.accountId } : {}), WRANGLER_SEND_METRICS: "false", FORCE_COLOR: "0" },
      maxBuffer: 64 * 1024 * 1024,
    });
    const ok = result.status === 0;
    const out = { ok, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
    if (!ok && !options.allowFailure) {
      throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed:\n${(out.stderr || out.stdout).trim().slice(-2000)}`);
    }
    return out;
  }

  json<T>(args: string[]): T {
    const { stdout } = this.run([...args, "--json"]);
    const start = stdout.search(/[[{]/);
    return JSON.parse(start >= 0 ? stdout.slice(start) : stdout) as T;
  }

  // Runs a command that fails harmlessly when the resource already exists.
  ensure(args: string[]): "created" | "exists" {
    const result = this.run(args, { allowFailure: true });
    if (result.ok) return "created";
    const text = `${result.stdout}\n${result.stderr}`.toLowerCase();
    if (/already exist|already enabled|already taken|is already|duplicate/.test(text)) return "exists";
    throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed:\n${text.trim().slice(-2000)}`);
  }

  // Whether a Basin Pipelines sink with this name exists. Creating one that does fails with an error that doesn't
  // say so. `sinks list --json` prints a JavaScript object dump rather than JSON, so the names are matched in the text.
  hasSink(name: string): boolean {
    let previous = "";
    for (let page = 1; ; page++) {
      const { stdout } = this.run(["basin", "pipelines", "sinks", "list", "--json", "--page", String(page)]);
      const names = [...stdout.matchAll(/\bname["']?:\s*["']([^"']+)["']/g)].map((match) => match[1]);
      if (names.includes(name)) return true;
      if (names.length === 0 || stdout === previous) return false;
      previous = stdout;
    }
  }

  // Whether the worker configured in `cwd` holds a secret. False when it was never deployed; any other failure throws,
  // so that a network or permission error is not taken for a missing secret.
  hasSecret(name: string, cwd: string): boolean {
    const args = ["secret", "list", "-c", "wrangler.generated.jsonc", "--format", "json"];
    const listed = this.run(args, { cwd, allowFailure: true });
    if (listed.ok) return listed.stdout.includes(`"${name}"`);
    const text = `${listed.stdout}\n${listed.stderr}`;
    if (/Worker ".*" not found/i.test(text)) return false;
    throw new Error(`wrangler secret list failed:\n${text.trim().slice(-2000)}`);
  }

  // Secrets go through a 0600 file in a fresh temp dir that is removed right after.
  withSecretsFile<T>(secrets: Record<string, string>, fn: (file: string) => T): T {
    const dir = mkdtempSync(join(tmpdir(), "loglane-"));
    const file = join(dir, "secrets.json");
    try {
      writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
      return fn(file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

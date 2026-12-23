import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APPS, runtimeTokenUrl } from "../config";
import { Wrangler } from "../wrangler";
import { agentInstructions, dockerProblem, installTarget, plainLink, sessionSecrets } from "./self-host";

// A checkout whose wrangler is a shell script.
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "loglane-test-"));
  mkdirSync(join(root, "node_modules", ".bin"), { recursive: true });
  for (const { dir } of Object.values(APPS)) mkdirSync(join(root, dir), { recursive: true });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function fakeWrangler(script: string): Wrangler {
  const bin = join(root, "node_modules", ".bin", "wrangler");
  writeFileSync(bin, `#!/bin/sh\n${script}\n`);
  chmodSync(bin, 0o755);
  return new Wrangler(root);
}

const HAS_SECRET = `echo '[{ "name": "LOGLANE_SESSION_SECRET", "type": "secret_text" }]'`;
const NOT_DEPLOYED = `echo 'Worker "loglane-api" not found.' >&2; exit 1`;
const secretList = (objects: string, api: string) => `case "$PWD" in */${APPS["workspace-objects"].dir}) ${objects};; */${APPS.api.dir}) ${api};; esac`;

test("the session secret is kept when both workers have it", () => {
  expect(sessionSecrets(root, fakeWrangler(secretList(HAS_SECRET, HAS_SECRET)), false)).toEqual({});
});

test("both workers get one new session secret when either lacks it", () => {
  for (const script of [secretList(HAS_SECRET, NOT_DEPLOYED), secretList(HAS_SECRET, "echo '[]'"), secretList("echo '[]'", HAS_SECRET)]) {
    const secrets = sessionSecrets(root, fakeWrangler(script), false);
    expect(secrets.api?.LOGLANE_SESSION_SECRET).toMatch(/^[\w-]{43}$/);
    expect(secrets["workspace-objects"]).toEqual(secrets.api);
  }
});

test("a failed secret list stops instead of replacing the session secret", () => {
  const wrangler = fakeWrangler(secretList(HAS_SECRET, "echo 'Authentication error [code: 10000]' >&2; exit 1"));
  expect(() => sessionSecrets(root, wrangler, false)).toThrow("Authentication error");
});

test("an existing sink is found on any page of wrangler's object dump", () => {
  const page = (name: string) => `echo "[ { id: 'x', name: '${name}', config: { table_name: 'events' } } ]"`;
  const wrangler = fakeWrangler(`case "$*" in *"--page 1") ${page("other")};; *"--page 2") ${page("loglane_sink")};; *) echo '[]';; esac`);
  expect(wrangler.hasSink("loglane_sink")).toBe(true);
  expect(wrangler.hasSink("loglane")).toBe(false);
  expect(wrangler.hasSink("events")).toBe(false);
});

test("the retention container needs Docker running and buildx", () => {
  expect(dockerProblem(() => true)).toBeNull();
  expect(dockerProblem(() => false)?.reason).toBe("Docker is not running");
  expect(dockerProblem((args) => args[0] !== "buildx")?.reason).toBe("Docker has no buildx plugin");
});

test("the installer ends with a Claude Code command for the install's own MCP server", () => {
  const text = agentInstructions("logs.example.com");
  expect(text).toContain('claude mcp add --transport http loglane https://logs.example.com/mcp \\\n  --header "Authorization: Bearer llk_..."');
  expect(text).toContain("Sign in at https://logs.example.com,");
});

test("a long link is printed whole, and opens whole from any row in a terminal", () => {
  const url = runtimeTokenUrl();
  expect(plainLink(url, false)).toBe(url);
  expect(plainLink(url, true)).toBe(`\x1b]8;;${url}\x1b\\${url}\x1b]8;;\x1b\\`);
});

test("install outside a checkout goes into ./loglane, and picks up one left there", () => {
  const path = join(root, "loglane");
  expect(installTarget(root)).toEqual({ path, state: "missing" });
  mkdirSync(join(path, "apps", "api"), { recursive: true });
  expect(installTarget(root)).toEqual({ path, state: "taken" });
  writeFileSync(join(path, "package.json"), JSON.stringify({ name: "loglane" }));
  expect(installTarget(root)).toEqual({ path, state: "checkout" });
});

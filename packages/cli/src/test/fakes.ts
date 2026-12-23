import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FetchLike } from "../client";
import type { Deps } from "../context";

export type Call = { method: string; url: string; path: string; headers: Record<string, string>; body: unknown };
type Handler = (call: Call) => { status?: number; body?: unknown } | undefined;

/** A fetch that answers from a route table, keyed "METHOD /path", and records every call. */
export function fakeFetch(routes: Record<string, Handler | { status?: number; body?: unknown }>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const call: Call = { method: init?.method ?? "GET", url: input, path: url.pathname, headers, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const route = routes[`${call.method} ${call.path}`];
    const result = typeof route === "function" ? route(call) : route;
    if (!result) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    return new Response(result.body === undefined ? "" : JSON.stringify(result.body), { status: result.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { fetch, calls };
}

export function fakeDeps(overrides: Partial<Deps> & { env?: Record<string, string | undefined> } = {}): Deps & { out: () => string; err: () => string; home: string } {
  let stdout = "";
  let stderr = "";
  let clock = 1_765_000_000_000;
  const home = mkdtempSync(join(tmpdir(), "loglane-cli-"));
  const deps: Deps = {
    env: {},
    home,
    hostname: "test-host",
    version: "0.0.0-test",
    fetch: async () => new Response("{}", { status: 500 }),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    stdout: {
      write: (text) => {
        stdout += text;
      },
    },
    stderr: {
      write: (text) => {
        stderr += text;
      },
    },
    stdoutTTY: false,
    stdinTTY: false,
    readStdin: async () => "",
    readFile: () => {
      throw new Error("no file");
    },
    openBrowser: () => true,
    ...overrides,
  };
  return Object.assign(deps, { out: () => stdout, err: () => stderr, home: deps.home });
}

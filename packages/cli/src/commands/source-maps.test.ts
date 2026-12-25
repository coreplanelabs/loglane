import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileFunction } from "node:vm";
import { main } from "../main";
import { fakeDeps, fakeFetch } from "../test/fakes";
import { debugIdFor, injectDebugId } from "./source-maps";

const ID = "7d0f3c1e-52c4-4d0e-9a51-0c6f2f3b8a11";
const WS = "ws_19b0c4e5a1f2h8t2efn8csrhq2k4m7xz";
const map = { version: 3, sources: ["../src/cart.ts"], sourcesContent: ["const secret = 1"], names: ["pay"], mappings: "AAAA,CAACA" };

function build() {
  const dir = mkdtempSync(join(tmpdir(), "loglane-maps-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "assets/app.js"), "var a=1;\n//# sourceMappingURL=app.js.map\n");
  writeFileSync(join(dir, "assets/app.js.map"), JSON.stringify(map));
  writeFileSync(join(dir, "sw.js"), "var b=2;\n");
  return dir;
}

async function upload(dir: string, status = 200, ...flags: string[]) {
  const puts: Array<{ path: string; body: unknown }> = [];
  const { fetch } = fakeFetch({});
  const deps = fakeDeps({
    env: { LOGLANE_URL: "https://logs.example.com", LOGLANE_API_KEY: "llk_test", LOGLANE_WORKSPACE: WS },
    fetch: async (url, init) => {
      if (init?.method !== "PUT") return fetch(url, init);
      puts.push({ path: new URL(url).pathname, body: JSON.parse(String(init.body)) });
      return Response.json(status === 200 ? {} : { message: "Missing the source_maps:write scope" }, { status });
    },
  });
  const code = await main(["source-maps", "upload", dir, "--json", ...flags], deps);
  return { code, puts, out: deps.out(), err: deps.err() };
}

test("a bundle gets its ID, and its map is uploaded without the source code", async () => {
  const dir = build();
  const { code, puts, out } = await upload(dir);
  expect(code).toBe(0);
  const { uploaded, withoutMap } = JSON.parse(out) as { uploaded: Array<{ file: string; debugId: string }>; withoutMap: number };
  expect([uploaded.length, uploaded[0]?.file, withoutMap]).toEqual([1, "assets/app.js", 1]);
  const id = uploaded[0]?.debugId as string;
  expect(puts).toEqual([{ path: `/api/v1/source-maps/${WS}/${id}`, body: { version: 3, sources: map.sources, names: map.names, mappings: `;${map.mappings}` } }]);
  expect(readFileSync(join(dir, "assets/app.js"), "utf8")).toMatch(new RegExp(`^!function.*sentry-dbid-${id}.*\\nvar a=1;\\n//# sourceMappingURL`));
  expect(readFileSync(join(dir, "sw.js"), "utf8")).toBe("var b=2;\n");
});

test("a second run changes nothing and uploads the same map", async () => {
  const dir = build();
  const first = await upload(dir);
  const files = () => ["assets/app.js", "assets/app.js.map"].map((file) => readFileSync(join(dir, file), "utf8"));
  const before = files();
  expect((await upload(dir)).puts).toEqual(first.puts);
  expect(files()).toEqual(before);
});

test("--delete-maps deletes a map once it is uploaded, and keeps it when the upload fails", async () => {
  const dir = build();
  const refused = await upload(dir, 403, "--delete-maps");
  expect(refused.code).not.toBe(0);
  expect(existsSync(join(dir, "assets/app.js.map"))).toBe(true);
  expect((await upload(dir, 200, "--delete-maps")).code).toBe(0);
  expect(existsSync(join(dir, "assets/app.js.map"))).toBe(false);
});

test("a folder with no source maps is an error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "loglane-maps-"));
  writeFileSync(join(dir, "app.js"), "var a=1;");
  const { code, puts } = await upload(dir);
  expect(code).not.toBe(0);
  expect(puts).toEqual([]);
});

test("the ID is a UUID made from the files", () => {
  expect(debugIdFor("a", "b")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(debugIdFor("a", "b")).toBe(debugIdFor("a", "b"));
  expect(debugIdFor("a", "b")).not.toBe(debugIdFor("ab", ""));
});

test("a hashbang and directives stay first, and the snippet runs", () => {
  const { code } = injectDebugId(`#!/usr/bin/env node\n/*! banner */\n"use strict";\nvar a = 1;`, map, ID);
  const lines = code.split("\n");
  expect(lines[0]).toBe("#!/usr/bin/env node");
  expect(lines[1]).toStartWith('"use strict";!function');
  expect(lines.slice(2).join("\n")).toBe(`/*! banner */\n"use strict";\nvar a = 1;`);
  compileFunction(lines.slice(1).join("\n"))();
  const ids = (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds ?? {};
  expect(Object.values(ids)).toContain(ID);
});

test("a map in sections moves down with its bundle", () => {
  const sections = [
    { offset: { line: 0, column: 0 }, map },
    { offset: { line: 4, column: 7 }, map },
  ];
  const moved = injectDebugId("a", { version: 3, sections }, ID).map;
  expect(moved.sections.map(({ offset }) => offset)).toEqual([
    { line: 1, column: 0 },
    { line: 5, column: 7 },
  ]);
});

test("a long run of comments with no directive after it is read quickly", () => {
  const comments = "/* a **/ // b\n/**/".repeat(2_000);
  const start = performance.now();
  expect(injectDebugId(`${comments}var a = 1;`, map, ID).code).toStartWith("!function");
  expect(injectDebugId(`${comments}'use strict';var a = 1;`, map, ID).code).toStartWith("'use strict';!function");
  expect(performance.now() - start).toBeLessThan(1_000);
});

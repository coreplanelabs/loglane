import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { MAX_SOURCE_MAP_BYTES, type SourceMap, toSourceMap } from "@loglane/core/source-maps";
import { bool, positional } from "../args";
import type { Command } from "../command";
import { CLIError, ExitCode } from "../errors";

// Each bundle and its map get the same debug ID. The bundle registers its own when it loads, under a stack trace that
// names its file, which is where the Sentry SDKs look it up; ingest then finds the map by it. Sentry's bundler plugins
// add the same snippet, and a bundle that has one is not changed.
const SNIPPET_ID = /sentry-dbid-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const snippet = (id: string) =>
  `!function(){try{var e="undefined"!=typeof globalThis?globalThis:"undefined"!=typeof window?window:"undefined"!=typeof self?self:global,n=(new e.Error).stack;n&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[n]="${id}",e._sentryDebugIdIdentifier="sentry-dbid-${id}")}catch(e){}}();`;

const HASHBANG = /^#!.*\n/;
// "use strict" and the like count only at the top of a file, so the line put above them repeats them.
const DIRECTIVES = /^(?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/|\/\/.*\n)*((?:(["'])use [a-z -]+\2\s*;\s*)+)/;
const MAP_URL = /^\/\/[#@] ?sourceMappingURL=(\S+)\s*$/gm;
const UPLOADS_AT_ONCE = 8;

/** The same files give the same ID, so running a build again doesn't store its maps twice. */
export function debugIdFor(code: string, map: string): string {
  const hex = createHash("sha256").update(code).update("\0").update(map).digest("hex");
  const variant = "89ab"[Number.parseInt(hex[16] as string, 16) % 4];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Puts the snippet on a line of its own at the top of a bundle, and moves its map down by that line. */
export function injectDebugId<T extends object>(code: string, map: T, id: string): { code: string; map: T } {
  const hashbang = HASHBANG.exec(code)?.[0] ?? "";
  const body = code.slice(hashbang.length);
  const directives = DIRECTIVES.exec(body)?.[1]?.trim() ?? "";
  const { mappings, sections } = map as { mappings?: string; sections?: Array<{ offset: { line: number; column: number } }> };
  return {
    code: `${hashbang}${directives}${snippet(id)}\n${body}`,
    map: {
      ...map,
      ...(typeof mappings === "string" ? { mappings: `;${mappings}` } : {}),
      ...(sections ? { sections: sections.map((section) => ({ ...section, offset: { ...section.offset, line: section.offset.line + 1 } })) } : {}),
      debug_id: id,
    },
  };
}

function scripts(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "node_modules" ? [] : scripts(path);
      return entry.isFile() && /\.[cm]?js$/.test(entry.name) ? [path] : [];
    });
}

// The file the bundle names, or the one beside it: a "hidden" source map is made without naming it.
function mapFileOf(file: string, code: string): string | null {
  const named = [...code.matchAll(MAP_URL)].at(-1)?.[1];
  const candidates = [named && !/^[a-z][a-z0-9+.-]*:/i.test(named) ? join(dirname(file), basename(named.split(/[?#]/)[0] as string)) : undefined, `${file}.map`];
  return candidates.find((candidate) => candidate !== undefined && existsSync(candidate)) ?? null;
}

interface Bundle {
  file: string;
  mapFile: string;
  debugId: string;
  map: SourceMap;
}

function prepare(file: string, name: string): Bundle | null {
  const code = readFileSync(file, "utf8");
  const mapFile = mapFileOf(file, code);
  if (!mapFile) return null;
  const mapText = readFileSync(mapFile, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(mapText);
  } catch {}
  if (!toSourceMap(parsed)) throw new CLIError(`${basename(mapFile)}, the map of ${name}, is not a version 3 source map`, ExitCode.GENERAL);

  let full = parsed as object;
  let debugId = SNIPPET_ID.exec(code)?.[1]?.toLowerCase();
  if (!debugId) {
    debugId = debugIdFor(code, mapText);
    const injected = injectDebugId(code, full, debugId);
    full = injected.map;
    writeFileSync(mapFile, JSON.stringify(full));
    writeFileSync(file, injected.code);
  }
  const map = toSourceMap(full) as SourceMap;
  if (Buffer.byteLength(JSON.stringify(map)) > MAX_SOURCE_MAP_BYTES) {
    throw new CLIError(`The map of ${name} is over ${MAX_SOURCE_MAP_BYTES / 1024 / 1024} MB without its source code`, ExitCode.GENERAL, "Split the bundle into smaller files");
  }
  return { file, mapFile, debugId, map };
}

export const sourceMapCommands: Command[] = [
  {
    name: "source-maps upload",
    auth: "api",
    description:
      "Link a browser build's files to their source maps and upload the maps, without the source code. Run it after the build and before the deploy: it changes the files",
    positional: [{ name: "dir", description: "The build's output folder" }],
    options: [{ flag: "--delete-maps", description: "Delete the .map files once uploaded, so they aren't deployed", type: "boolean" }],
    examples: ["loglane source-maps upload dist", "loglane source-maps upload dist --delete-maps"],
    async execute(ctx, args) {
      const dir = resolve(positional(args, 0, "dir"));
      if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new CLIError(`${dir} is not a folder`, ExitCode.USAGE);
      const bundles: Bundle[] = [];
      const files = scripts(dir);
      for (const file of files) {
        const bundle = prepare(file, relative(dir, file));
        if (bundle) bundles.push(bundle);
      }
      if (!bundles.length) {
        throw new CLIError(`No JavaScript file with a source map in ${dir}`, ExitCode.GENERAL, "Turn source maps on in your bundler, for example build.sourcemap in Vite");
      }
      const client = ctx.client();
      for (let i = 0; i < bundles.length; i += UPLOADS_AT_ONCE) {
        await Promise.all(
          bundles.slice(i, i + UPLOADS_AT_ONCE).map(async ({ debugId, map, mapFile }) => {
            await client.request({ method: "PUT", path: await ctx.wsPath("source-maps", debugId), body: map });
            if (bool(args, "deleteMaps")) rmSync(mapFile);
          }),
        );
      }
      const uploaded = bundles.map(({ file, debugId }) => ({ file: relative(dir, file), debugId }));
      const without = files.length - bundles.length;
      ctx.done(
        { uploaded, withoutMap: without },
        `Uploaded ${uploaded.length} source map${uploaded.length === 1 ? "" : "s"}${without ? `. ${without} file${without === 1 ? " has" : "s have"} no source map` : ""}`,
      );
    },
  },
];

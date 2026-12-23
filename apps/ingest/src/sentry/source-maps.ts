import * as logger from "@loglane/core/logger";
import { DEBUG_ID, type FlatSourceMap, MAX_SOURCE_MAP_BYTES, type SourceMap, sourceMapKey, toSourceMap } from "@loglane/core/source-maps";
import type { EnvelopeItem, Json } from "./envelope";
import { exceptionsOf, framesOf, MAX_FRAMES } from "./stack";

// Turns the frames of a minified bundle back into the original files, lines and functions, with the maps that
// `loglane source-maps upload` stored. It runs before the stack is printed, so issues are grouped by the original code
// and a new build doesn't make a new issue. A frame with no map stays as it came.

/** Where a frame is in the bundle. Both count from 0, as the map does. */
export interface Position {
  line: number;
  column: number;
}

export interface Original {
  source: string;
  line: number;
  column: number;
  /** The original name of what is at exactly this position, when the map has one. */
  name: string | undefined;
}

// Files looked up per request: each one is a read from R2.
const MAX_MAPS = 10;
const MAX_CACHED = 5000;

// ---------- reading a map ----------

const BASE64 = new Int8Array(128).fill(-1);
for (const [value, char] of [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].entries()) BASE64[char.charCodeAt(0)] = value;
const COMMA = 44;
const SEMICOLON = 59;

function sourcePath(map: FlatSourceMap, index: number): string | null {
  const source = map.sources[index];
  if (!source) return null;
  const full = map.sourceRoot && !/^([a-z][a-z0-9+.-]*:|\/)/i.test(source) ? `${map.sourceRoot.replace(/\/$/, "")}/${source}` : source;
  // `webpack://app/./src/cart.ts` and `../../src/cart.ts` are both src/cart.ts.
  return full
    .replace(/^(webpack|turbopack|rollup|vite):\/\/[^/]*\//, "")
    .replace(/^(\.{0,2}\/)+/, (dots) => (dots === "/" ? "/" : ""))
    .replace(/\?.*$/, "");
}

// Walks the mappings once and keeps only what was asked for: decoded whole, a large map takes many times its size.
function findInFlat(map: FlatSourceMap, positions: Position[]): Array<Original | null> {
  const found: Array<Original | null> = positions.map(() => null);
  const at = (order: number) => positions[wanted[order] as number];
  const wanted = [...positions.keys()].sort((a, b) => {
    const [one, two] = [positions[a] as Position, positions[b] as Position];
    return one.line - two.line || one.column - two.column;
  });
  let next = 0;

  const { mappings } = map;
  const fields = [0, 0, 0, 0, 0];
  let [line, column, source, originalLine, originalColumn, name] = [0, 0, 0, 0, 0, 0];
  let [count, value, shift] = [0, 0, 0];
  // The last segment read on this line. It covers the code up to the next one, or to the end of the line.
  let segment: { column: number; source: number; line: number; originalColumn: number; name: number } | null = null;
  const settle = (before: number) => {
    for (let position = at(next); position?.line === line && position.column < before; position = at(++next)) {
      const path = segment && sourcePath(map, segment.source);
      if (!segment || !path) continue;
      found[wanted[next] as number] = {
        source: path,
        line: segment.line,
        column: segment.originalColumn,
        name: segment.column === position.column ? map.names?.[segment.name] : undefined,
      };
    }
  };

  for (let i = 0; i <= mappings.length && next < wanted.length; i++) {
    const code = i < mappings.length ? mappings.charCodeAt(i) : SEMICOLON;
    if (code !== COMMA && code !== SEMICOLON) {
      const digit = BASE64[code] ?? -1;
      if (digit < 0 || shift > 30) throw new Error("The source map's mappings are malformed");
      value += (digit & 31) * 2 ** shift;
      if (digit & 32) {
        shift += 5;
        continue;
      }
      if (count < 5) fields[count] = value % 2 ? -Math.floor(value / 2) : value / 2;
      count++;
      value = 0;
      shift = 0;
      continue;
    }
    if (count) {
      column += fields[0] as number;
      if (count >= 4) {
        source += fields[1] as number;
        originalLine += fields[2] as number;
        originalColumn += fields[3] as number;
        if (count >= 5) name += fields[4] as number;
      }
      if (at(next)?.line === line) {
        settle(column);
        // A segment with no source marks code the bundler added.
        segment = { column, source: count >= 4 ? source : -1, line: originalLine, originalColumn, name: count >= 5 ? name : -1 };
      }
      count = 0;
    }
    if (code === SEMICOLON) {
      settle(Number.POSITIVE_INFINITY);
      segment = null;
      line++;
      column = 0;
    }
  }
  return found;
}

export function findOriginals(map: SourceMap, positions: Position[]): Array<Original | null> {
  if (!("sections" in map)) return findInFlat(map, positions);
  const sectionOf = ({ line, column }: Position) => map.sections.findLastIndex(({ offset }) => offset.line < line || (offset.line === line && offset.column <= column));
  const bySection = new Map<number, number[]>();
  for (const [index, position] of positions.entries()) {
    const section = sectionOf(position);
    bySection.set(section, [...(bySection.get(section) ?? []), index]);
  }
  const out: Array<Original | null> = positions.map(() => null);
  for (const [at, indexes] of bySection) {
    const section = map.sections[at];
    if (!section) continue;
    const { offset } = section;
    const inside = indexes.map((index) => {
      const { line, column } = positions[index] as Position;
      return { line: line - offset.line, column: line === offset.line ? column - offset.column : column };
    });
    for (const [i, original] of findInFlat(section.map, inside).entries()) out[indexes[i] as number] = original;
  }
  return out;
}

// ---------- an event's frames ----------

interface MinifiedFrame {
  frame: Json;
  debugId: string;
  position: Position;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const fileOf = (frame: Json) => text(frame.abs_path) || text(frame.filename);

function debugIds(event: Json): Map<string, string> {
  const images = (event.debug_meta as { images?: unknown } | null | undefined)?.images;
  const ids = new Map<string, string>();
  for (const image of Array.isArray(images) ? (images as Array<Json | null>) : []) {
    const id = text(image?.debug_id).toLowerCase();
    if (image?.type === "sourcemap" && text(image.code_file) && DEBUG_ID.test(id)) ids.set(text(image.code_file), id);
  }
  return ids;
}

function minifiedFrame(frame: Json, ids: Map<string, string>): MinifiedFrame | null {
  const debugId = ids.get(fileOf(frame));
  const { lineno, colno } = frame;
  if (!debugId || !Number.isInteger(lineno) || !Number.isInteger(colno) || (lineno as number) < 1 || (colno as number) < 1) return null;
  return { frame, debugId, position: { line: (lineno as number) - 1, column: (colno as number) - 1 } };
}

const REFLECTIVE: ReadonlySet<string> = new Set(["call", "apply", "bind"]);

// A map names the thing at a position, not the function around it. So a function's name is read where it was called: at
// the frame below it. Failing that, the bundle's own name is kept if it is too long to be a minified one.
function functionName(frame: Json, caller: Original | null | undefined): string | undefined {
  if (caller?.name && !REFLECTIVE.has(caller.name)) return caller.name;
  const parts = text(frame.function).split(/[. ]/);
  const own = parts.at(-1) ?? "";
  if (own.length <= 3 || own === "<anonymous>") return undefined;
  return parts.length > 1 && (parts.at(-2) as string).length > 3 ? parts.slice(-2).join(".") : own;
}

function rewrite(frame: Json, original: Original, caller: Original | null | undefined): void {
  frame.function = functionName(frame, caller);
  frame.abs_path = original.source;
  frame.filename = original.source;
  frame.lineno = original.line + 1;
  frame.colno = original.column + 1;
}

// ---------- the stored maps ----------

// What was found, kept while the isolate lives: an error that repeats is looked up once.
const cache = new Map<string, Original | null>();
const cacheKey = (workspaceId: string, { debugId, position }: MinifiedFrame) => `${workspaceId}/${debugId}:${position.line}:${position.column}`;

function remember(key: string, original: Original | null): void {
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string);
  cache.set(key, original);
}

async function readMap(bucket: R2Bucket, workspaceId: string, debugId: string): Promise<SourceMap | null> {
  const object = await bucket.get(sourceMapKey(workspaceId, debugId));
  if (!object) return null;
  if (object.size > MAX_SOURCE_MAP_BYTES) {
    await object.body.cancel();
    return null;
  }
  return toSourceMap(await object.json());
}

export async function resolveFrames(bucket: R2Bucket | undefined, workspaceId: string, items: EnvelopeItem[]): Promise<void> {
  if (!bucket) return;
  const stacks: Array<Array<MinifiedFrame | null>> = [];
  for (const { type, payload } of items) {
    if (type !== "event") continue;
    const ids = debugIds(payload);
    if (!ids.size) continue;
    for (const exception of exceptionsOf(payload))
      stacks.push(
        framesOf(exception)
          .slice(-MAX_FRAMES)
          .map((frame) => minifiedFrame(frame, ids)),
      );
  }

  const found = new Map<string, Original | null>();
  const missing = new Map<string, MinifiedFrame[]>();
  for (const minified of stacks.flat()) {
    if (!minified) continue;
    const key = cacheKey(workspaceId, minified);
    const cached = cache.get(key);
    if (cached !== undefined) found.set(key, cached);
    else missing.set(minified.debugId, [...(missing.get(minified.debugId) ?? []), minified]);
  }

  // One at a time, so that only one map is in memory.
  for (const [debugId, frames] of [...missing].slice(0, MAX_MAPS)) {
    try {
      const map = await readMap(bucket, workspaceId, debugId);
      if (!map) continue;
      const originals = findOriginals(
        map,
        frames.map(({ position }) => position),
      );
      for (const [index, frame] of frames.entries()) {
        const key = cacheKey(workspaceId, frame);
        found.set(key, originals[index] ?? null);
        remember(key, originals[index] ?? null);
      }
    } catch (error) {
      logger.warn("Could not read a source map; its frames stay minified", { workspaceId, debugId }, error);
    }
  }

  for (const stack of stacks) {
    const originals = stack.map((minified) => (minified ? found.get(cacheKey(workspaceId, minified)) : null));
    // Sentry's frames run from the outermost call, so a frame's caller is the one before it.
    for (const [index, minified] of stack.entries()) {
      const original = originals[index];
      if (minified && original) rewrite(minified.frame, original, originals[index - 1]);
    }
  }
}

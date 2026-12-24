// Browser source maps, shared by the api worker that stores them and the ingest worker that reads them. A bundle and
// its map carry the same debug ID, which the Sentry SDKs send with an error for each file in its stack trace.

/** A map without its source code. Reading one this large takes about 60 MB, of the 128 the ingest worker has. */
export const MAX_SOURCE_MAP_BYTES = 15 * 1024 * 1024;

export const DEBUG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface FlatSourceMap {
  version: 3;
  sources: Array<string | null>;
  sourceRoot?: string | null;
  names?: string[];
  mappings: string;
}

/** The form some bundlers use for a file made of several: each section's map starts at its offset. */
export interface SectionedSourceMap {
  version: 3;
  sections: Array<{ offset: { line: number; column: number }; map: FlatSourceMap }>;
}

export type SourceMap = FlatSourceMap | SectionedSourceMap;

const isStrings = (value: unknown, orNull = false): boolean => Array.isArray(value) && value.every((item) => typeof item === "string" || (orNull && item === null));
const isPosition = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 0;

function flat(value: unknown): FlatSourceMap | null {
  if (!value || typeof value !== "object") return null;
  const { sources, sourceRoot, names, mappings } = value as Record<string, unknown>;
  if (!isStrings(sources, true) || typeof mappings !== "string" || (names !== undefined && !isStrings(names))) return null;
  return {
    version: 3,
    sources: sources as Array<string | null>,
    ...(typeof sourceRoot === "string" && sourceRoot ? { sourceRoot } : {}),
    names: (names as string[] | undefined) ?? [],
    mappings,
  };
}

/** The parts of a version 3 source map that locate code, without the source code itself. Null when it isn't one. */
export function toSourceMap(value: unknown): SourceMap | null {
  if (!value || typeof value !== "object" || (value as { version?: unknown }).version !== 3) return null;
  const { sections } = value as { sections?: unknown };
  if (sections === undefined) return flat(value);
  if (!Array.isArray(sections)) return null;
  const out: SectionedSourceMap["sections"] = [];
  for (const section of sections as Array<{ offset?: { line?: unknown; column?: unknown }; map?: unknown } | null>) {
    const map = flat(section?.map);
    const { line, column } = section?.offset ?? {};
    if (!map || !isPosition(line) || !isPosition(column)) return null;
    out.push({ offset: { line: line as number, column: column as number }, map });
  }
  return { version: 3, sections: out };
}

export const sourceMapPrefix = (workspaceId: string) => `source-maps/${workspaceId}/`;
export const sourceMapKey = (workspaceId: string, debugId: string) => `${sourceMapPrefix(workspaceId)}${debugId}.json`;

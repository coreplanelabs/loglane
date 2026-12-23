import { Database } from "bun:sqlite";
import { join } from "node:path";
import { newId } from "@loglane/core";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "../schemas";
import type { StoreEnv, WorkspaceDB } from "../store";

export function memoryKv(): KVNamespace {
  const map = new Map<string, { value: unknown; metadata: unknown }>();
  return {
    get: async (key: string, options?: string | { type?: string }) => {
      const value = (map.get(key)?.value as string | undefined) ?? null;
      return value !== null && (typeof options === "string" ? options : options?.type) === "json" ? JSON.parse(value) : value;
    },
    getWithMetadata: async (key: string) => ({ value: map.get(key)?.value ?? null, metadata: map.get(key)?.metadata ?? null }),
    put: async (key: string, value: unknown, options?: { metadata?: unknown }) => void map.set(key, { value, metadata: options?.metadata ?? null }),
    delete: async (key: string) => void map.delete(key),
    list: async ({ prefix = "" }: { prefix?: string } = {}) => ({ keys: [...map.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  } as unknown as KVNamespace;
}

// A workspace's database for tests: bun:sqlite with the object's own migrations applied, synchronous
// like the Durable Object's.
export function testDb(sqlite = new Database(":memory:")): WorkspaceDB {
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: join(import.meta.dir, "..", "drizzle") });
  return db as unknown as WorkspaceDB;
}

// Raw SQL against the same database, shaped like D1's prepare/bind, for tests that poke at rows.
function rawD1(sqlite: Database): D1Database {
  const prepare = (query: string) => {
    let params: unknown[] = [];
    const statement = {
      bind(...values: unknown[]) {
        params = values;
        return statement;
      },
      async first<T>() {
        return (sqlite.query(query).get(...(params as never[])) ?? null) as T;
      },
      async all<T>() {
        return { results: sqlite.query(query).all(...(params as never[])) as T[], success: true, meta: {} };
      },
      async run() {
        const res = sqlite.query(query).run(...(params as never[]));
        return { success: true, results: [], meta: { changes: res.changes } };
      },
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

export function testStore(overrides: Partial<StoreEnv> = {}): StoreEnv & { DB: D1Database } {
  const sqlite = new Database(":memory:");
  return { db: testDb(sqlite), DB: rawD1(sqlite), workspaceId: newId("workspace"), KV: memoryKv(), ...overrides };
}

import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type * as schema from "./schemas";

// The workspace's own SQLite database: drizzle over the Durable Object's storage in production, and over
// bun:sqlite in tests. Both are synchronous drivers, so a transaction's callback must not await.
// biome-ignore lint/suspicious/noExplicitAny: the run result differs between the two drivers.
export type WorkspaceDB = BaseSQLiteDatabase<"sync", any, typeof schema>;

// What every workspace operation is handed: the database, the workspace it belongs to, and the key
// that seals stored link tokens.
export interface StoreEnv {
  db: WorkspaceDB;
  workspaceId: string;
  // The secret box's key (see @loglane/store/crypto): KV holds it when LOGLANE_SESSION_SECRET is unset.
  KV: KVNamespace;
  LOGLANE_SESSION_SECRET?: string;
  // The DO index, where public link tokens are registered so a link finds its workspace.
  DO_INDEX?: D1Database;
}

export function getDrizzleClient(env: StoreEnv): WorkspaceDB {
  return env.db;
}

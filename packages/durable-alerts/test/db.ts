import { Database } from "bun:sqlite";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import type { AlertDB } from "../operations/alert";
import * as schema from "../schemas";

// An alert's database for tests: bun:sqlite with the object's own migrations applied, synchronous like
// the Durable Object's.
export function testAlertDb(): AlertDB {
  const db = drizzle(new Database(":memory:"), { schema });
  migrate(db, { migrationsFolder: join(import.meta.dir, "..", "drizzle") });
  return db as unknown as AlertDB;
}

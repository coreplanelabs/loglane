import { Database } from "bun:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// A D1Database over bun:sqlite with the drizzle migrations applied, for tests. It covers what drizzle's
// D1 driver calls: prepare/bind with first, all, run and raw, and batch.
// `folder` is the migrations to apply: "drizzle" for the core database, "drizzle-index" for the DO index.
export function testD1(folder: "drizzle" | "drizzle-index" = "drizzle"): D1Database {
  const db = new Database(":memory:");
  const dir = join(import.meta.dir, "..", folder);
  for (const file of readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    for (const statement of readFileSync(join(dir, file), "utf8").split("--> statement-breakpoint")) if (statement.trim()) db.exec(statement);
  }
  const prepare = (sql: string) => {
    let params: unknown[] = [];
    const statement = {
      bind(...values: unknown[]) {
        params = values;
        return statement;
      },
      async first<T>(column?: string) {
        const row = (db.query(sql).get(...(params as never[])) as Record<string, unknown> | null) ?? null;
        return (column && row ? row[column] : row) as T;
      },
      async all<T>() {
        return { results: db.query(sql).all(...(params as never[])) as T[], success: true, meta: {} };
      },
      async raw<T>() {
        return db.query(sql).values(...(params as never[])) as T[];
      },
      async run() {
        const res = db.query(sql).run(...(params as never[]));
        return { success: true, results: [], meta: { changes: res.changes } };
      },
    };
    return statement;
  };
  // D1 runs a batch as one transaction.
  const batch = async (statements: Array<{ all: () => Promise<unknown> }>) => {
    db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.all());
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  return { prepare, batch } as unknown as D1Database;
}

export const testStore = () => ({ DB: testD1() });

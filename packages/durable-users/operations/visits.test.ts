import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "../schemas";
import type { UserDB } from "./types";
import { forgetWorkspace, listVisits, recordVisit } from "./visits";

function testDb(): UserDB {
  const db = drizzle(new Database(":memory:"), { schema });
  migrate(db, { migrationsFolder: join(import.meta.dir, "..", "drizzle") });
  return db as unknown as UserDB;
}

test("visits are listed most recent first and counted", async () => {
  const db = testDb();
  await recordVisit(db, "ws_a", 100);
  await recordVisit(db, "ws_b", 200);
  await recordVisit(db, "ws_a", 300);
  const rows = await listVisits(db);
  expect(rows.map((row) => row.workspaceId)).toEqual(["ws_a", "ws_b"]);
  expect(rows[0]?.visits).toBe(2);
  await forgetWorkspace(db, "ws_a");
  expect((await listVisits(db)).map((row) => row.workspaceId)).toEqual(["ws_b"]);
});

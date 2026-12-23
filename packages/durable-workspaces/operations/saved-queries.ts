import { Exception, newId } from "@loglane/core";
import { sanitizeExplorerQuery } from "@loglane/telemetry/explorer";
import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../store";
import type { SavedQuery, SavedQueryRow } from "../models";
import { savedQueries } from "../schemas/saved-queries";
import { notFound, versionConflict, withoutSoftDelete } from "./versioned";

export type { SavedQuery } from "../models";

// A stored query whose JSON can no longer be read is skipped, so one bad row cannot fail the list.
// A readable one goes through the sanitiser, which drops fields the explorer no longer knows.
function toSavedQuery(row: SavedQueryRow): SavedQuery | null {
  if (row.query === null || typeof row.query !== "object") return null;
  return { ...withoutSoftDelete(row), query: sanitizeExplorerQuery(row.query) };
}

function nameTaken(name: string): Exception {
  return new Exception(`A saved query named “${name}” already exists. Choose another name.`, 409, { code: "name_taken", name });
}

const live = isNull(savedQueries.deletedAt);

// Checked first for a clear answer; the unique index on lower(name) still refuses a save that races it.
// Deleted queries do not hold on to their names (the index is partial too).
async function assertNameFree(env: StoreEnv, name: string, exceptId?: string): Promise<void> {
  const clash = and(live, sql`lower(${savedQueries.name}) = lower(${name})`);
  const [row] = await getDrizzleClient(env)
    .select({ id: savedQueries.id })
    .from(savedQueries)
    .where(exceptId ? and(clash, ne(savedQueries.id, exceptId)) : clash)
    .limit(1);
  if (row) throw nameTaken(name);
}

// Drizzle wraps the driver error, so the constraint message may be on the cause.
const isUniqueViolation = (error: unknown) => {
  const { message, cause } = (error ?? {}) as { message?: string; cause?: { message?: string } };
  return /UNIQUE constraint failed/i.test(`${message ?? error} ${cause?.message ?? ""}`);
};

export async function listSavedQueries(env: StoreEnv): Promise<SavedQuery[]> {
  const rows = await getDrizzleClient(env).select().from(savedQueries).where(live).orderBy(desc(savedQueries.updatedAt));
  return rows.map(toSavedQuery).filter((row): row is SavedQuery => row !== null);
}

export async function getSavedQuery(env: StoreEnv, id: string): Promise<SavedQuery | null> {
  const [row] = await getDrizzleClient(env)
    .select()
    .from(savedQueries)
    .where(and(eq(savedQueries.id, id), live))
    .limit(1);
  return row ? toSavedQuery(row) : null;
}

export async function createSavedQuery(env: StoreEnv, params: { name: string; description?: string | null; query: unknown; createdBy?: string | null }): Promise<SavedQuery> {
  await assertNameFree(env, params.name);
  const now = Date.now();
  try {
    const [row] = await getDrizzleClient(env)
      .insert(savedQueries)
      .values({
        id: newId("saved_query"),
        name: params.name,
        description: params.description ?? null,
        query: sanitizeExplorerQuery(params.query),
        createdBy: params.createdBy ?? null,
        lastEditedBy: params.createdBy ?? null,
        createdAt: now,
        updatedAt: now,
        version: 1,
      })
      .returning();
    return toSavedQuery(row as SavedQueryRow) as SavedQuery;
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(params.name);
    throw error;
  }
}

export async function updateSavedQuery(
  env: StoreEnv,
  id: string,
  params: { version: number; name?: string; description?: string | null; query?: unknown; editedBy?: string | null },
): Promise<SavedQuery> {
  if (params.name !== undefined) await assertNameFree(env, params.name, id);
  const set: Partial<typeof savedQueries.$inferInsert> = { updatedAt: Date.now() };
  if (params.name !== undefined) set.name = params.name;
  if (params.description !== undefined) set.description = params.description;
  if (params.query !== undefined) set.query = sanitizeExplorerQuery(params.query);
  if (params.editedBy !== undefined) set.lastEditedBy = params.editedBy;
  let row: SavedQueryRow | undefined;
  try {
    [row] = await getDrizzleClient(env)
      .update(savedQueries)
      .set({ ...set, version: sql`${savedQueries.version} + 1` })
      .where(and(eq(savedQueries.id, id), eq(savedQueries.version, params.version), live))
      .returning();
  } catch (error) {
    if (isUniqueViolation(error) && params.name !== undefined) throw nameTaken(params.name);
    throw error;
  }
  if (row) return toSavedQuery(row) ?? { ...withoutSoftDelete(row), query: sanitizeExplorerQuery(null) };
  const current = await getDrizzleClient(env)
    .select({ version: savedQueries.version })
    .from(savedQueries)
    .where(and(eq(savedQueries.id, id), live))
    .limit(1);
  if (!current[0]) throw notFound("saved query", id);
  throw versionConflict("query", id, current[0].version);
}

// Soft: the row stays with deleted_at set. Dashboards keep their own copies of queries, so deleting a
// saved query touches nothing else.
export async function deleteSavedQuery(env: StoreEnv, id: string, deletedBy?: string | null): Promise<void> {
  const rows = await getDrizzleClient(env)
    .update(savedQueries)
    .set({ deletedAt: Date.now(), deletedBy: deletedBy ?? null, ...(deletedBy !== undefined && { lastEditedBy: deletedBy }) })
    .where(and(eq(savedQueries.id, id), live))
    .returning({ id: savedQueries.id });
  if (rows.length === 0) throw notFound("saved query", id);
}

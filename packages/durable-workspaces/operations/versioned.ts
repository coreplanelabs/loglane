import { Exception } from "@loglane/core";
import { type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

// Saved queries and dashboards are versioned: an update names the version it read and is refused with a
// 409 if someone saved in between, instead of silently overwriting their change. The `code` tells this
// 409 apart from a taken name.
export function notFound(what: string, id: string): Exception {
  return new Exception(`No ${what} ${id}.`, 404, { id });
}

export function versionConflict(what: string, id: string, current: number): Exception {
  return new Exception(`This ${what} was changed since you opened it. Reload it to see the latest version, then save again.`, 409, {
    code: "version_conflict",
    id,
    version: current,
  });
}

// Rows are handed out without their soft-delete columns (see models/soft-delete.ts).
export function withoutSoftDelete<T extends { deletedAt: unknown; deletedBy: unknown }>(row: T): Omit<T, "deletedAt" | "deletedBy"> {
  const { deletedAt: _deletedAt, deletedBy: _deletedBy, ...rest } = row;
  return rest;
}

// Enabled/disabled state is stored as `disabled_at`, when it was disabled (null while enabled). The API
// still takes `enabled: boolean`: on create, false means disabled now.
export const disabledAtOnCreate = (enabled: boolean | undefined, now: number): number | null => (enabled === false ? now : null);

// On update: true clears it, false sets it to now unless it is already disabled (keeping the first time),
// and undefined leaves it alone.
export function disabledAtOnUpdate(enabled: boolean | undefined, column: AnySQLiteColumn, now: number): SQL | null | undefined {
  if (enabled === undefined) return undefined;
  return enabled ? null : sql`coalesce(${column}, ${now})`;
}

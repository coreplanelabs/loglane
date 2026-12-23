import { Exception } from "@loglane/core";

export type Dialect = "lake" | "wae";

const KEY_PATTERN = /^[A-Za-z0-9_.:@/$-]{1,256}$/;
const MAX_LITERAL_CHARS = 4096;

// Basin SQL reads standard SQL literals, where only a doubled quote escapes. Analytics Engine reads
// ClickHouse literals, where a backslash is also an escape character, so it is doubled first.
export function sqlString(value: string, dialect: Dialect): string {
  if (value.length > MAX_LITERAL_CHARS) {
    throw new Exception("Telemetry query value is too long", 400, { maxChars: MAX_LITERAL_CHARS, length: value.length });
  }
  if (value.includes("\u0000")) {
    throw new Exception("Telemetry query value contains a NUL character", 400, {});
  }
  if (dialect === "wae") return `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
  return `'${value.replaceAll("'", "''")}'`;
}

export function sqlNumber(value: unknown): string {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isFinite(number)) {
    throw new Exception("Telemetry filter value is not a number", 400, { value: String(value) });
  }
  return String(number);
}

export function assertKey(key: string): string {
  if (!KEY_PATTERN.test(key)) {
    throw new Exception("Telemetry key is not valid", 400, {
      key: key.slice(0, 300),
      guidance: "A key holds 1 to 256 characters from A-Z, a-z, 0-9 and _ . : @ / $ -.",
    });
  }
  return key;
}

// A workspace id as `newId("workspace")` makes it. Every query names its workspace, and the id goes into SQL,
// so anything else is refused before a query is built.
export const WORKSPACE_ID_PATTERN = /^ws_[0-9a-z]{32}$/;

export function assertWorkspaceId(workspaceId: unknown): string {
  if (typeof workspaceId !== "string" || !WORKSPACE_ID_PATTERN.test(workspaceId)) {
    throw new Exception("Telemetry query has no valid workspace", 400, { workspaceId: typeof workspaceId === "string" ? workspaceId.slice(0, 64) : typeof workspaceId });
  }
  return workspaceId;
}

// The tenant clause, the first of every WHERE: the lake's `workspaceId` column, or Analytics Engine's index1.
export function workspaceClause(workspaceId: string, dialect: Dialect): string {
  const id = sqlString(assertWorkspaceId(workspaceId), dialect);
  return dialect === "lake" ? `"workspaceId" = ${id}` : `index1 = ${id}`;
}

export function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

export function splitList(value: unknown): string[] {
  const items = String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (items.length === 0) {
    throw new Exception("Telemetry list filter has no values", 400, { guidance: "Give the values as one comma-separated string." });
  }
  if (items.length > 100) {
    throw new Exception("Telemetry list filter has too many values", 400, { count: items.length, max: 100 });
  }
  return items;
}

export function isoTimestamp(ms: number): string {
  return new Date(ms).toISOString();
}

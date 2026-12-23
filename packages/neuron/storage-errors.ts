// workerd reports a damaged SQLite file as "database disk image is malformed: SQLITE_CORRUPT";
// drizzle wraps that in a "Failed query" error carrying the original as `cause`. Nothing running
// inside the Durable Object can repair the file, so a match is terminal for every retry loop.
const SQLITE_CORRUPT_RE = /SQLITE_CORRUPT|database disk image is malformed/i;
const MAX_CAUSE_DEPTH = 4;

export function isSqliteCorruptError(err: unknown, depth = 0): boolean {
  if (depth > MAX_CAUSE_DEPTH) return false;
  if (typeof err === "string") return SQLITE_CORRUPT_RE.test(err);
  if (!(err instanceof Error)) return false;
  if (SQLITE_CORRUPT_RE.test(err.message)) return true;
  return isSqliteCorruptError((err as Error & { cause?: unknown }).cause, depth + 1);
}

export function storageErrorReason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

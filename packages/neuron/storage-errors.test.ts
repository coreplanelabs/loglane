import { expect, test } from "bun:test";
import { workspaceIdFromObjectName } from "./log-identity";
import { isSqliteCorruptError, storageErrorReason } from "./storage-errors";

test("a corrupt SQLite file is recognised in a message, a string, or a drizzle cause chain", () => {
  expect(isSqliteCorruptError(new Error("database disk image is malformed: SQLITE_CORRUPT"))).toBe(true);
  expect(isSqliteCorruptError("SQLITE_CORRUPT")).toBe(true);
  const wrapped = new Error("Failed query: select 1", { cause: new Error("database disk image is malformed") });
  expect(isSqliteCorruptError(wrapped)).toBe(true);
});

test("other errors are not corruption", () => {
  expect(isSqliteCorruptError(new Error("SQLITE_BUSY"))).toBe(false);
  expect(isSqliteCorruptError(new Error("Failed query", { cause: new Error("UNIQUE constraint failed") }))).toBe(false);
  expect(isSqliteCorruptError(undefined)).toBe(false);
  expect(isSqliteCorruptError({ message: "SQLITE_CORRUPT" })).toBe(false);
});

test("the cause chain is followed only a few levels deep", () => {
  let err: Error = new Error("SQLITE_CORRUPT");
  for (let i = 0; i < 10; i++) err = new Error("Failed query", { cause: err });
  expect(isSqliteCorruptError(err)).toBe(false);
});

test("storageErrorReason reads an error's message, or stringifies anything else", () => {
  expect(storageErrorReason(new Error("disk full"))).toBe("disk full");
  expect(storageErrorReason("boom")).toBe("boom");
  expect(storageErrorReason(42)).toBe("42");
});

test("a per-workspace object's name yields its workspace id", () => {
  expect(workspaceIdFromObjectName("ws_abc123")).toBe("ws_abc123");
  expect(workspaceIdFromObjectName("ws_abc123.thread_9")).toBe("ws_abc123");
  expect(workspaceIdFromObjectName("usr_abc123")).toBeUndefined();
  expect(workspaceIdFromObjectName(undefined)).toBeUndefined();
});

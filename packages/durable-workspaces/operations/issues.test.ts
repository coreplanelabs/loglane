import { expect, test } from "bun:test";
import { testStore } from "../test/store";
import { createHash } from "node:crypto";
import type { IssueOccurrenceBatch } from "../models/issues";

// The ingest worker derives ids synchronously, as deterministicId("issue", fingerprint) does.
const issueIdFor = (fingerprint: string) => `iss_${createHash("sha256").update(`issue:${fingerprint}`).digest("hex").slice(0, 24)}`;
import { getIssue, listIssueServices, listIssues, MAX_ISSUES_PER_BATCH, recordIssueOccurrences, updateIssueStatus } from "./issues";

function occurrence(overrides: Partial<IssueOccurrenceBatch> = {}): IssueOccurrenceBatch {
  const fingerprint = overrides.fingerprint ?? "a".repeat(40);
  return {
    id: issueIdFor(fingerprint),
    fingerprint,
    dataset: "traces",
    service: "api",
    exceptionType: "TypeError",
    message: "Cannot read properties of undefined (reading 'id')",
    culprit: "getUser (/app/users.ts)",
    stacktrace: "TypeError: boom\n    at getUser (/app/users.ts:4:2)",
    traceId: "t1",
    spanId: "s1",
    firstSeenAt: 1_000,
    lastSeenAt: 2_000,
    count: 3,
    ...overrides,
  };
}

test("occurrences of one fingerprint add up on one issue that keeps the latest sample", async () => {
  const env = testStore();
  await recordIssueOccurrences(env, [occurrence()]);
  await recordIssueOccurrences(env, [occurrence({ firstSeenAt: 500, lastSeenAt: 5_000, count: 2, message: "newer", traceId: "t2", stacktrace: null })]);
  // An older occurrence arriving late moves the counts but not the sample.
  await recordIssueOccurrences(env, [occurrence({ firstSeenAt: 1_500, lastSeenAt: 1_500, count: 1, message: "older", traceId: "t0" })]);

  const issue = await getIssue(env, issueIdFor("a".repeat(40)));
  expect(issue).toMatchObject({ count: 6, firstSeenAt: 500, lastSeenAt: 5_000, message: "newer", lastTraceId: "t2", status: "open", version: 1 });
  // A missing stack keeps the one already stored.
  expect(issue?.stacktrace).toContain("at getUser");
  expect(issue?.id).toMatch(/^iss_/);
});

test("an occurrence after resolving reopens the issue as a regression; ignored stays ignored", async () => {
  const env = testStore();
  const id = issueIdFor("a".repeat(40));
  await recordIssueOccurrences(env, [occurrence()]);
  const resolved = await updateIssueStatus(env, id, { version: 1, status: "resolved" });
  expect(resolved).toMatchObject({ status: "resolved", version: 2 });
  expect(resolved.resolvedAt).toBeGreaterThan(0);

  // Occurrences from before the resolve (late data) leave it resolved.
  await recordIssueOccurrences(env, [occurrence({ lastSeenAt: 2_000, count: 1 })]);
  expect((await getIssue(env, id))?.status).toBe("resolved");

  const later = (resolved.resolvedAt ?? 0) + 1_000;
  await recordIssueOccurrences(env, [occurrence({ firstSeenAt: later, lastSeenAt: later, count: 1 })]);
  const regressed = await getIssue(env, id);
  expect(regressed).toMatchObject({ status: "open", regressedAt: later, regressionCount: 1, version: 3, count: 5 });

  await updateIssueStatus(env, id, { version: 3, status: "ignored" });
  await recordIssueOccurrences(env, [occurrence({ firstSeenAt: later + 1, lastSeenAt: later + 1, count: 4 })]);
  expect(await getIssue(env, id)).toMatchObject({ status: "ignored", count: 9, regressionCount: 1, version: 4 });
});

test("a status change based on a stale version is a 409; an unknown issue a 404", async () => {
  const env = testStore();
  const id = issueIdFor("a".repeat(40));
  await recordIssueOccurrences(env, [occurrence()]);
  // Counting occurrences does not bump the version, so a busy issue can still be resolved.
  await recordIssueOccurrences(env, [occurrence({ lastSeenAt: 9_000 })]);
  await updateIssueStatus(env, id, { version: 1, status: "resolved" });
  await expect(updateIssueStatus(env, id, { version: 1, status: "ignored" })).rejects.toMatchObject({ statusCode: 409, metadata: { code: "version_conflict", version: 2 } });
  await expect(updateIssueStatus(env, "iss_missing", { version: 1, status: "open" })).rejects.toMatchObject({ statusCode: 404 });
});

test("one batch writes at most the cap of distinct issues", async () => {
  const env = testStore();
  const many = Array.from({ length: MAX_ISSUES_PER_BATCH + 5 }, (_, i) => occurrence({ fingerprint: i.toString(16).padStart(40, "0") }));
  await recordIssueOccurrences(env, many);
  expect((await listIssues(env, { limit: 100 })).issues).toHaveLength(MAX_ISSUES_PER_BATCH);
});

test("issues filter by status, service and text, sort by last seen or count, and page with a cursor", async () => {
  const env = testStore();
  const fp = (n: number) => n.toString(16).padStart(40, "0");
  await recordIssueOccurrences(env, [
    occurrence({ fingerprint: fp(1), service: "api", lastSeenAt: 3_000, count: 1, exceptionType: "TypeError", message: "boom" }),
    occurrence({ fingerprint: fp(2), service: "web", lastSeenAt: 2_000, count: 10, exceptionType: "RangeError", message: "out of range 100%" }),
    occurrence({ fingerprint: fp(3), service: "api", lastSeenAt: 1_000, count: 5, exceptionType: "DatabaseError", message: "deadlock" }),
    occurrence({ fingerprint: fp(4), service: null, lastSeenAt: 500, count: 2, exceptionType: "Error", message: "x" }),
  ]);
  await updateIssueStatus(env, issueIdFor(fp(3)), { version: 1, status: "resolved" });

  const ids = (list: { issues: Array<{ id: string }> }) => list.issues.map((issue) => issue.id);
  expect(ids(await listIssues(env))).toEqual([fp(1), fp(2), fp(3), fp(4)].map(issueIdFor));
  expect(ids(await listIssues(env, { sort: "count" }))).toEqual([fp(2), fp(3), fp(4), fp(1)].map(issueIdFor));
  expect(ids(await listIssues(env, { status: "open", service: "api" }))).toEqual([issueIdFor(fp(1))]);
  expect(ids(await listIssues(env, { q: "rangeerror" }))).toEqual([issueIdFor(fp(2))]);
  // LIKE wildcards in the search are literal.
  expect(ids(await listIssues(env, { q: "100%" }))).toEqual([issueIdFor(fp(2))]);
  expect(ids(await listIssues(env, { q: "%" }))).toEqual([issueIdFor(fp(2))]);

  const first = await listIssues(env, { sort: "count", limit: 3 });
  expect(first.nextCursor).toBeTruthy();
  const second = await listIssues(env, { sort: "count", limit: 3, cursor: first.nextCursor ?? "" });
  expect(ids(second)).toEqual([issueIdFor(fp(1))]);
  expect(second.nextCursor).toBeNull();
  await expect(listIssues(env, { cursor: "nonsense" })).rejects.toMatchObject({ statusCode: 400 });

  expect(await listIssueServices(env)).toEqual(["api", "web"]);
});

test("recording says which issues were new and which a regression reopened, for ingest's events", async () => {
  const env = testStore();
  const first = await recordIssueOccurrences(env, [occurrence()]);
  expect(first.detected.map((batch) => batch.id)).toEqual([issueIdFor("a".repeat(40))]);
  expect(first.reopened).toEqual([]);
  const again = await recordIssueOccurrences(env, [occurrence({ count: 1 })]);
  expect(again).toEqual({ detected: [], reopened: [] });
  const resolved = await updateIssueStatus(env, issueIdFor("a".repeat(40)), { version: 1, status: "resolved" });
  const later = (resolved.resolvedAt ?? 0) + 1_000;
  const back = await recordIssueOccurrences(env, [occurrence({ firstSeenAt: later, lastSeenAt: later, count: 1 })]);
  expect(back.detected).toEqual([]);
  expect(back.reopened.map((batch) => batch.id)).toEqual([issueIdFor("a".repeat(40))]);
});

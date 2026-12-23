import { Exception } from "@loglane/core";
import { type AnyColumn, and, asc, desc, eq, inArray, isNotNull, lt, or, type SQL, sql } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../store";
import type { Issue, IssueOccurrenceBatch, IssueStatus } from "../models/issues";
import { ISSUE_STATUSES, issues } from "../schemas/issues";
import { notFound, versionConflict } from "./versioned";

export type { Issue, IssueOccurrenceBatch, IssueStatus } from "../models/issues";
export { ISSUE_STATUSES } from "../schemas/issues";

export const ISSUE_SORTS = ["last_seen", "count"] as const;
export type IssueSort = (typeof ISSUE_SORTS)[number];
export const DEFAULT_ISSUE_PAGE = 50;
export const MAX_ISSUE_PAGE = 100;
// One ingest batch writes at most this many issues, so a storm of distinct errors cannot turn one
// request into a large write. The rest are picked up by later batches.
export const MAX_ISSUES_PER_BATCH = 50;

// Counts and timing always move; the latest sample moves only for a newer occurrence. A resolved issue
// that sees an occurrence after it was resolved reopens as a regression; an ignored one stays ignored.
// SQLite evaluates every SET expression against the row as it was, so the CASEs agree with each other.
// What a batch changed, for ingest's internal events: issues seen for the first time, and resolved issues that
// happened again (and so were reopened).
export interface RecordedIssues {
  detected: IssueOccurrenceBatch[];
  reopened: IssueOccurrenceBatch[];
}

export async function recordIssueOccurrences(env: StoreEnv, batches: IssueOccurrenceBatch[]): Promise<RecordedIssues> {
  const capped = batches.slice(0, MAX_ISSUES_PER_BATCH);
  if (!capped.length) return { detected: [], reopened: [] };
  const db = getDrizzleClient(env);
  const now = Date.now();
  const before = new Map(
    db
      .select({ id: issues.id, status: issues.status, resolvedAt: issues.resolvedAt })
      .from(issues)
      .where(
        inArray(
          issues.id,
          capped.map((batch) => batch.id),
        ),
      )
      .all()
      .map((row) => [row.id, row]),
  );
  const detected = capped.filter((batch) => !before.has(batch.id));
  const reopened = capped.filter((batch) => {
    const row = before.get(batch.id);
    return row?.status === "resolved" && batch.lastSeenAt > (row.resolvedAt ?? 0);
  });
  const newer = sql`excluded.last_seen_at >= ${issues.lastSeenAt}`;
  const regressed = sql`(${issues.status} = 'resolved' AND excluded.last_seen_at > coalesce(${issues.resolvedAt}, 0))`;
  const latest = (value: SQL, current: AnyColumn) => sql`CASE WHEN ${newer} THEN ${value} ELSE ${current} END`;
  const statements = capped.map((batch) =>
    db
      .insert(issues)
      .values({
        id: batch.id,
        fingerprint: batch.fingerprint,
        dataset: batch.dataset,
        service: batch.service,
        exceptionType: batch.exceptionType,
        message: batch.message,
        culprit: batch.culprit,
        stacktrace: batch.stacktrace,
        lastTraceId: batch.traceId,
        lastSpanId: batch.spanId,
        firstSeenAt: batch.firstSeenAt,
        lastSeenAt: batch.lastSeenAt,
        count: batch.count,
        status: "open",
        regressionCount: 0,
        version: 1,
        // Opened by ingest: no creator, and no editor until someone changes the status.
        createdBy: null,
        lastEditedBy: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: issues.id,
        set: {
          count: sql`${issues.count} + excluded.count`,
          firstSeenAt: sql`min(${issues.firstSeenAt}, excluded.first_seen_at)`,
          lastSeenAt: sql`max(${issues.lastSeenAt}, excluded.last_seen_at)`,
          message: latest(sql`excluded.message`, issues.message),
          culprit: latest(sql`coalesce(excluded.culprit, ${issues.culprit})`, issues.culprit),
          stacktrace: latest(sql`coalesce(excluded.stacktrace, ${issues.stacktrace})`, issues.stacktrace),
          lastTraceId: latest(sql`coalesce(excluded.last_trace_id, ${issues.lastTraceId})`, issues.lastTraceId),
          lastSpanId: latest(sql`coalesce(excluded.last_span_id, ${issues.lastSpanId})`, issues.lastSpanId),
          status: sql`CASE WHEN ${regressed} THEN 'open' ELSE ${issues.status} END`,
          regressedAt: sql`CASE WHEN ${regressed} THEN excluded.last_seen_at ELSE ${issues.regressedAt} END`,
          regressionCount: sql`CASE WHEN ${regressed} THEN ${issues.regressionCount} + 1 ELSE ${issues.regressionCount} END`,
          version: sql`CASE WHEN ${regressed} THEN ${issues.version} + 1 ELSE ${issues.version} END`,
          updatedAt: now,
        },
      }),
  );
  db.transaction(() => {
    for (const statement of statements) statement.run();
  });
  return { detected, reopened };
}

export interface IssueListParams {
  status?: IssueStatus;
  service?: string;
  dataset?: string;
  q?: string;
  sort?: IssueSort;
  limit?: number;
  cursor?: string;
}

interface Cursor {
  v: number;
  id: string;
}

function encodeCursor(cursor: Cursor): string {
  return btoa(JSON.stringify(cursor)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decodeCursor(value: string): Cursor {
  try {
    const parsed = JSON.parse(atob(value.replaceAll("-", "+").replaceAll("_", "/"))) as Partial<Cursor>;
    if (typeof parsed.v === "number" && Number.isFinite(parsed.v) && typeof parsed.id === "string") return { v: parsed.v, id: parsed.id };
  } catch {}
  throw new Exception("The cursor is not valid. Start again from the first page.", 400);
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

// Newest (or most frequent) first, with the id breaking ties so the keyset cursor is exact.
export async function listIssues(env: StoreEnv, params: IssueListParams = {}): Promise<{ issues: Issue[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(1, params.limit ?? DEFAULT_ISSUE_PAGE), MAX_ISSUE_PAGE);
  const sortColumn = params.sort === "count" ? issues.count : issues.lastSeenAt;
  const where: SQL[] = [];
  if (params.status) where.push(eq(issues.status, params.status));
  if (params.service) where.push(eq(issues.service, params.service));
  if (params.dataset) where.push(eq(issues.dataset, params.dataset));
  const q = params.q?.trim();
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    where.push(sql`(${issues.message} LIKE ${pattern} ESCAPE '\\' OR ${issues.exceptionType} LIKE ${pattern} ESCAPE '\\')`);
  }
  if (params.cursor) {
    const cursor = decodeCursor(params.cursor);
    where.push(or(lt(sortColumn, cursor.v), and(eq(sortColumn, cursor.v), lt(issues.id, cursor.id))) as SQL);
  }
  const rows = await getDrizzleClient(env)
    .select()
    .from(issues)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(sortColumn), desc(issues.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? encodeCursor({ v: params.sort === "count" ? last.count : last.lastSeenAt, id: last.id }) : null;
  return { issues: page, nextCursor };
}

export async function getIssue(env: StoreEnv, id: string): Promise<Issue | null> {
  const [row] = await getDrizzleClient(env).select().from(issues).where(eq(issues.id, id)).limit(1);
  return row ?? null;
}

export async function listIssueServices(env: StoreEnv): Promise<string[]> {
  const rows = await getDrizzleClient(env)
    .selectDistinct({ service: issues.service })
    .from(issues)
    .where(and(isNotNull(issues.service), sql`${issues.service} != ''`))
    .orderBy(asc(issues.service));
  return rows.map((row) => row.service as string);
}

// Resolve, ignore or reopen. `version` is the version the change is based on; `editedBy` becomes the
// issue's last editor.
export async function updateIssueStatus(env: StoreEnv, id: string, params: { version: number; status: IssueStatus; editedBy?: string | null }): Promise<Issue> {
  if (!ISSUE_STATUSES.includes(params.status)) throw new Exception(`Status must be one of ${ISSUE_STATUSES.join(", ")}.`, 400);
  const now = Date.now();
  const set: Partial<typeof issues.$inferInsert> = { status: params.status, updatedAt: now };
  if (params.status === "resolved") set.resolvedAt = now;
  if (params.editedBy !== undefined) set.lastEditedBy = params.editedBy;
  const [row] = await getDrizzleClient(env)
    .update(issues)
    .set({ ...set, version: sql`${issues.version} + 1` })
    .where(and(eq(issues.id, id), eq(issues.version, params.version)))
    .returning();
  if (row) return row;
  const current = await getIssue(env, id);
  if (!current) throw notFound("issue", id);
  throw versionConflict("issue", id, current.version);
}

import type { BasinSqlError, BasinSqlQueryResult } from "@loglane/basin-sql";
import { Exception } from "@loglane/core";
import type { Timeframe } from "@loglane/telemetry/query";
import type { EngineDeps } from "./run-query";
import { compileUserSql } from "./user-sql";
import { validateScope } from "./validate";

export type SqlRequest = { workspaceId: string; timeframe: Timeframe; datasets?: string[]; query: string };

export type SqlResult = {
  columns: BasinSqlQueryResult["columns"];
  rows: BasinSqlQueryResult["rows"];
  rowCount: number;
  limit: number;
  limitReached: boolean;
  statistics: { elapsed: number; bytesRead: number | null };
};

const MAX_REASON_CHARS = 500;

export async function runSql(deps: Pick<EngineDeps, "lake">, request: SqlRequest): Promise<SqlResult> {
  validateScope(request);
  const { sql, limit } = compileUserSql(request.query, request);
  // Once: a query that ran out of time would read, and bill, the same data again.
  const { result, error } = await deps.lake.execute(sql, 1).catch((failure: unknown) => {
    if (!(failure instanceof Exception) || failure.metadata?.timeoutMs === undefined) throw failure;
    const slow = new Exception("The query did not finish in 30 seconds, or the lake could not be reached. Use a shorter timeframe, or filter before joining.", 503);
    slow.cause = failure.metadata;
    throw slow;
  });
  if (error) return failed(error, limit);
  const { columns = [], rows = [], rowCount = 0, executionTimeMs = 0, bytesScanned } = result ?? {};
  return { columns, rows, rowCount, limit, limitReached: rowCount >= limit, statistics: { elapsed: executionTimeMs, bytesRead: bytesScanned ?? null } };
}

function failed(error: BasinSqlError, limit: number): SqlResult {
  const status = Number(error.code);
  const throwWithCause = (message: string, code: 400 | 500 | 503, metadata?: Record<string, unknown>): never => {
    const failure = new Exception(message, code, metadata);
    failure.cause = { engine: "lake", code: error.code, engineError: error.message };
    throw failure;
  };
  if (status === 404) {
    if (/warehouse/i.test(error.message)) throwWithCause("The telemetry lake is not set up: the R2 bucket has no Basin Catalog. Run `loglane install` and try again.", 503);
    // The pipeline creates the table with its first write, so before any event lands there is nothing to read.
    return { columns: [], rows: [], rowCount: 0, limit, limitReached: false, statistics: { elapsed: 0, bytesRead: null } };
  }
  if (error.kind === "engine_shed") throwWithCause("The lake is busy. Try again in a few seconds.", 503);
  // The caller wrote this SQL, so unlike the other queries' it gets the engine's reason. It can quote a value the
  // query computed, which is always the workspace's own: see user-sql.ts.
  if (status >= 400 && status < 500 && status !== 401 && status !== 403)
    throwWithCause(`The query failed: ${error.message.slice(0, MAX_REASON_CHARS)}`, 400, { code: "sql_failed" });
  return throwWithCause("The telemetry lake did not answer the query", 500);
}

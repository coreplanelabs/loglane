import { emitSystemEvent } from "./events";
import * as logger from "@loglane/core/logger";
import { LAKE_INGEST_COLUMN, LAKE_NAMESPACE, LAKE_TABLE_NAME } from "@loglane/basin-sql";
import { finishRetentionRun, startRetentionRun } from "@loglane/store/retention";
import type { Bindings } from "./bindings";

export const DEFAULT_RETENTION_DAYS = 30;
export const MIN_RETENTION_DAYS = 2;
// 100 years. A cutoff further back stops being a valid date, and retention would fail instead of keeping everything.
export const MAX_RETENTION_DAYS = 36_500;
export const RETENTION_INSTANCE = "retention";
const DAY_MS = 24 * 60 * 60 * 1000;

export function retentionDays(env: Pick<Bindings, "RETENTION_DAYS">): number {
  const parsed = Number(env.RETENTION_DAYS);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_RETENTION_DAYS;
  return Math.min(MAX_RETENTION_DAYS, Math.max(MIN_RETENTION_DAYS, Math.floor(parsed)));
}

// The oldest event the lake keeps: what the retention job deletes ingested before (UTC midnight `days` days
// ago), when retention is set up. Analytics Engine keeps three months regardless, so its queries start here
// to show no more than the lake holds. Undefined when retention does not run, and the lake keeps everything.
export function retentionFloorMs(env: Pick<Bindings, "RETENTION_DAYS" | "LAKE_OPS" | "LAKE_CATALOG_TOKEN">, now: Date): number | undefined {
  if (!env.LAKE_OPS || !env.LAKE_CATALOG_TOKEN) return undefined;
  const todayStart = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  return todayStart - retentionDays(env) * DAY_MS;
}

export type ExpiryRequest = {
  before: string;
  tables: [{ key: string; uri: string; warehouse: string; namespace: string; table: string; column: string }];
};

// Everything ingested before UTC midnight `days` days ago goes. The table is partitioned by the
// day of __ingest_ts, so the container drops whole data files and rewrites nothing.
export function expiryRequest(env: Pick<Bindings, "CLOUDFLARE_ACCOUNT_ID" | "LAKE_BUCKET">, days: number, now: Date): ExpiryRequest {
  const todayStart = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  const before = new Date(todayStart - days * DAY_MS).toISOString().slice(0, 10);
  return {
    before,
    tables: [
      {
        key: "telemetry",
        uri: `https://catalog.cloudflarestorage.com/${env.CLOUDFLARE_ACCOUNT_ID}/${env.LAKE_BUCKET}`,
        warehouse: `${env.CLOUDFLARE_ACCOUNT_ID}_${env.LAKE_BUCKET}`,
        namespace: LAKE_NAMESPACE,
        table: LAKE_TABLE_NAME,
        column: LAKE_INGEST_COLUMN,
      },
    ],
  };
}

type ExpiryResult = { error?: string; tables?: Array<{ key: string; ok: boolean; deletedRows?: number; error?: string }> };

export async function runRetention(env: Bindings, now: Date): Promise<{ ok: boolean; detail: string }> {
  if (!env.LAKE_OPS || !env.LAKE_CATALOG_TOKEN) {
    logger.warn("Retention skipped: the lake-ops container or LAKE_CATALOG_TOKEN is not configured");
    return { ok: false, detail: "Retention is not configured: deploy with the lake-ops container and set LAKE_CATALOG_TOKEN." };
  }
  const days = retentionDays(env);
  const request = expiryRequest(env, days, now);
  const runId = await startRetentionRun(env, { retentionDays: days, cutoff: request.before });
  try {
    const result = await env.LAKE_OPS.getByName(RETENTION_INSTANCE).expire(JSON.stringify(request));
    if (result.status !== 200) throw new Error(`The container answered ${result.status}: ${result.body.slice(0, 500)}`);
    const parsed = JSON.parse(result.body) as ExpiryResult;
    const table = parsed.tables?.[0];
    if (parsed.error || !table?.ok) throw new Error(parsed.error ?? table?.error ?? "The container returned no result");
    const detail = `Deleted ${table.deletedRows ?? 0} rows ingested before ${request.before}.`;
    await finishRetentionRun(env, runId, "succeeded", detail);
    logger.info("Retention expired old telemetry", { before: request.before, deletedRows: table.deletedRows });
    await retentionEvent(env, "retention_run.completed", runId, days, detail);
    return { ok: true, detail };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    await finishRetentionRun(env, runId, "failed", detail);
    logger.error("Retention failed", { before: request.before }, error);
    await retentionEvent(env, "retention_run.failed", runId, days, detail);
    return { ok: false, detail };
  }
}

// Retention runs once for the whole deployment, so its events belong to no workspace.
function retentionEvent(env: Bindings, type: "retention_run.completed" | "retention_run.failed", runId: string, days: number, detail: string): Promise<void> {
  return emitSystemEvent(env, { type, origin: "system:cron", workspaceId: "", resource: { type: "retention_run", id: runId }, data: { days, detail } });
}

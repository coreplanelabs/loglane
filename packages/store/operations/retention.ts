import { newId } from "@loglane/core";
import { desc, eq } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../d1";
import type { RetentionRun } from "../models";
import { retentionRuns } from "../schemas/retention-runs";

export type { RetentionRun } from "../models";

export async function startRetentionRun(env: StoreEnv, params: { retentionDays: number; cutoff: string }): Promise<string> {
  const id = newId("retention_run");
  await getDrizzleClient(env).insert(retentionRuns).values({ id, startedAt: Date.now(), status: "running", retentionDays: params.retentionDays, cutoff: params.cutoff });
  return id;
}

export async function finishRetentionRun(env: StoreEnv, id: string, status: "succeeded" | "failed", detail: string): Promise<void> {
  await getDrizzleClient(env)
    .update(retentionRuns)
    .set({ finishedAt: Date.now(), status, detail: detail.slice(0, 4000) })
    .where(eq(retentionRuns.id, id));
}

export async function listRetentionRuns(env: StoreEnv, limit = 10): Promise<RetentionRun[]> {
  return getDrizzleClient(env).select().from(retentionRuns).orderBy(desc(retentionRuns.startedAt)).limit(limit);
}

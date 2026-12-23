import { desc, eq, sql } from "drizzle-orm";
import { workspaceVisits } from "../schemas";
import type { UserDB } from "./types";

export async function recordVisit(db: UserDB, workspaceId: string, at = Date.now()): Promise<void> {
  await db
    .insert(workspaceVisits)
    .values({ workspaceId, lastVisitedAt: at, visits: 1 })
    .onConflictDoUpdate({ target: workspaceVisits.workspaceId, set: { lastVisitedAt: at, visits: sql`${workspaceVisits.visits} + 1` } });
}

export async function listVisits(db: UserDB): Promise<Array<{ workspaceId: string; lastVisitedAt: number; visits: number }>> {
  return db.select().from(workspaceVisits).orderBy(desc(workspaceVisits.lastVisitedAt));
}

export async function forgetWorkspace(db: UserDB, workspaceId: string): Promise<void> {
  await db.delete(workspaceVisits).where(eq(workspaceVisits.workspaceId, workspaceId));
}

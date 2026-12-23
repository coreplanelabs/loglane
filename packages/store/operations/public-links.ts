import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { sha256Hex } from "../crypto";
import type { StoreEnv } from "../d1";
import { type PublicLinkKind, publicLinks } from "../index-schemas";
import { getWorkspace } from "./workspaces";

// The DO index (binding DO_INDEX): which workspace holds a public link's token. Written by the
// workspace's Durable Object when it mints or revokes a link, read by the public routes.
export interface PublicLinkEnv {
  DO_INDEX?: D1Database;
}

const client = (db: D1Database) => drizzle(db, { schema: { publicLinks } });

export async function registerPublicLink(env: PublicLinkEnv, params: { token: string; kind: PublicLinkKind; workspaceId: string; resourceId: string }): Promise<void> {
  if (!env.DO_INDEX) return;
  await client(env.DO_INDEX)
    .insert(publicLinks)
    .values({ tokenHash: await sha256Hex(params.token), kind: params.kind, workspaceId: params.workspaceId, resourceId: params.resourceId, createdAt: Date.now() })
    .onConflictDoNothing();
}

export async function unregisterPublicLink(env: PublicLinkEnv, tokenHash: string): Promise<void> {
  if (!env.DO_INDEX) return;
  await client(env.DO_INDEX).delete(publicLinks).where(eq(publicLinks.tokenHash, tokenHash));
}

export async function unregisterResourceLinks(env: PublicLinkEnv, resourceId: string): Promise<void> {
  if (!env.DO_INDEX) return;
  await client(env.DO_INDEX).delete(publicLinks).where(eq(publicLinks.resourceId, resourceId));
}

export async function unregisterWorkspaceLinks(env: PublicLinkEnv, workspaceId: string): Promise<void> {
  if (!env.DO_INDEX) return;
  await client(env.DO_INDEX).delete(publicLinks).where(eq(publicLinks.workspaceId, workspaceId));
}

// Null too when the workspace was deleted: its links stop working with it.
export async function findPublicLink(env: Required<PublicLinkEnv> & StoreEnv, token: string, kind: PublicLinkKind): Promise<{ workspaceId: string; resourceId: string } | null> {
  const row = await client(env.DO_INDEX)
    .select()
    .from(publicLinks)
    .where(eq(publicLinks.tokenHash, await sha256Hex(token)))
    .get();
  if (row?.kind !== kind || !(await getWorkspace(env, row.workspaceId))) return null;
  return { workspaceId: row.workspaceId, resourceId: row.resourceId };
}

import { Exception, newId, randomString, slugify } from "@loglane/core";
import { and, asc, eq, isNull, lte } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../d1";
import { getDefaultPermissionScopes, type PermissionString, type WorkspacePosition } from "../schemas/permissions";
import { users } from "../schemas/users";
import { apiKeys, invites, telemetryTokens, workspaceMembers, workspaces } from "../schemas/workspaces";

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type Workspace = WorkspaceRow;
export type WorkspaceMember = typeof workspaceMembers.$inferSelect;

// How long a deleted workspace's data is kept before it is purged.
export const WORKSPACE_PURGE_AFTER_MS = 60 * 24 * 60 * 60 * 1000;

// Workspaces are read on every authorized request, so they stay in the isolate's memory briefly; a change
// made through this module clears the entry here, and another isolate sees it within the TTL.
const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { row: WorkspaceRow | null; expiresAt: number }>();

export function clearWorkspaceCache() {
  cache.clear();
}

export async function getWorkspace(env: StoreEnv, id: string, includeDeleted = false): Promise<WorkspaceRow | null> {
  const now = Date.now();
  const hit = cache.get(id);
  let row: WorkspaceRow | null;
  if (hit && hit.expiresAt > now) row = hit.row;
  else {
    row = (await getDrizzleClient(env).select().from(workspaces).where(eq(workspaces.id, id)).get()) ?? null;
    cache.set(id, { row, expiresAt: now + CACHE_TTL_MS });
  }
  if (!row || (!includeDeleted && row.deletedAt !== null)) return null;
  return row;
}

export async function getWorkspaceBySlug(env: StoreEnv, slug: string): Promise<WorkspaceRow | null> {
  const row = await getDrizzleClient(env)
    .select()
    .from(workspaces)
    .where(and(eq(workspaces.slug, slug.toLowerCase()), isNull(workspaces.deletedAt)))
    .get();
  return row ?? null;
}

export async function getWorkspaceByDomain(env: StoreEnv, domain: string): Promise<WorkspaceRow | null> {
  const row = await getDrizzleClient(env)
    .select()
    .from(workspaces)
    .where(and(eq(workspaces.domain, domain.toLowerCase()), isNull(workspaces.deletedAt)))
    .orderBy(asc(workspaces.createdAt))
    .get();
  return row ?? null;
}

// A slug is free if no workspace, deleted or not, holds it: a deleted workspace keeps its slug until purged.
async function slugTaken(env: StoreEnv, slug: string): Promise<boolean> {
  const row = await getDrizzleClient(env).select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, slug)).get();
  return !!row;
}

// On a collision the slug gets a random suffix once; a second collision is refused.
export async function availableSlug(env: StoreEnv, wanted: string): Promise<string> {
  const slug = slugify(wanted);
  if (!(await slugTaken(env, slug))) return slug;
  const suffixed = `${slug.slice(0, 57)}-${randomString(6)}`;
  if (!(await slugTaken(env, suffixed))) return suffixed;
  throw new Exception(`The slug ${slug} is taken.`, 409, { code: "slug_conflict", slug });
}

export async function createWorkspace(
  env: StoreEnv,
  params: { name: string; slug: string; ownerId: string; description?: string | null; domain?: string | null },
): Promise<WorkspaceRow> {
  const now = Date.now();
  const row: WorkspaceRow = {
    id: newId("workspace"),
    slug: await availableSlug(env, params.slug),
    name: params.name.trim(),
    description: params.description ?? null,
    domain: params.domain ?? null,
    autoJoinEnabledAt: null,
    ownerId: params.ownerId,
    createdBy: params.ownerId,
    lastEditedBy: params.ownerId,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    deletedBy: null,
    purgeAfter: null,
    purgedAt: null,
    initialisedAt: null,
    iconUpdatedAt: null,
  };
  await getDrizzleClient(env).insert(workspaces).values(row);
  cache.delete(row.id);
  return row;
}

export async function updateWorkspace(
  env: StoreEnv,
  id: string,
  params: { name?: string; slug?: string; description?: string | null; domain?: string | null; autoJoinEnabled?: boolean; editedBy: string },
): Promise<WorkspaceRow> {
  const current = await getWorkspace(env, id);
  if (!current) throw new Exception(`No workspace ${id}.`, 404);
  const patch: Partial<WorkspaceRow> = { updatedAt: Date.now(), lastEditedBy: params.editedBy };
  if (params.name !== undefined) patch.name = params.name.trim();
  if (params.description !== undefined) patch.description = params.description;
  if (params.domain !== undefined) patch.domain = params.domain?.toLowerCase() ?? null;
  if (params.autoJoinEnabled !== undefined) patch.autoJoinEnabledAt = params.autoJoinEnabled ? (current.autoJoinEnabledAt ?? Date.now()) : null;
  if (params.slug !== undefined && params.slug !== current.slug) {
    const slug = slugify(params.slug);
    if (await slugTaken(env, slug)) throw new Exception(`The slug ${slug} is taken.`, 409, { code: "slug_conflict", slug });
    patch.slug = slug;
  }
  const [row] = await getDrizzleClient(env).update(workspaces).set(patch).where(eq(workspaces.id, id)).returning();
  cache.delete(id);
  return row as WorkspaceRow;
}

// Records that the workspace's icon changed (`at`), or that it has none (null).
export async function setWorkspaceIconUpdatedAt(env: StoreEnv, id: string, at: number | null): Promise<void> {
  await getDrizzleClient(env).update(workspaces).set({ iconUpdatedAt: at }).where(eq(workspaces.id, id));
  cache.delete(id);
}

export async function markWorkspaceInitialised(env: StoreEnv, id: string): Promise<void> {
  await getDrizzleClient(env).update(workspaces).set({ initialisedAt: Date.now() }).where(eq(workspaces.id, id));
  cache.delete(id);
}

export async function softDeleteWorkspace(env: StoreEnv, id: string, deletedBy: string): Promise<WorkspaceRow> {
  const now = Date.now();
  const [row] = await getDrizzleClient(env)
    .update(workspaces)
    .set({ deletedAt: now, deletedBy, purgeAfter: now + WORKSPACE_PURGE_AFTER_MS, updatedAt: now, lastEditedBy: deletedBy })
    .where(and(eq(workspaces.id, id), isNull(workspaces.deletedAt)))
    .returning();
  cache.delete(id);
  if (!row) throw new Exception(`No workspace ${id}.`, 404);
  return row;
}

// Deleted workspaces whose data is due to go, longest overdue first.
export async function listWorkspacesToPurge(env: StoreEnv, now: number, limit = 100): Promise<WorkspaceRow[]> {
  return getDrizzleClient(env)
    .select()
    .from(workspaces)
    .where(and(lte(workspaces.purgeAfter, now), isNull(workspaces.purgedAt)))
    .orderBy(asc(workspaces.purgeAfter))
    .limit(limit);
}

// The last step of a purge: everything D1 holds of the workspace goes, and its slug is free again. The row
// itself stays, without anything that names the workspace, as the record that it was purged.
export async function purgeWorkspaceRows(env: StoreEnv, id: string, now: number): Promise<void> {
  const db = getDrizzleClient(env);
  await db.batch([
    db.delete(workspaceMembers).where(eq(workspaceMembers.workspaceId, id)),
    db.delete(invites).where(eq(invites.workspaceId, id)),
    db.delete(apiKeys).where(eq(apiKeys.workspaceId, id)),
    db.delete(telemetryTokens).where(eq(telemetryTokens.workspaceId, id)),
    db
      .update(workspaces)
      .set({ slug: `purged-${id}`, name: "", description: null, domain: null, iconUpdatedAt: null, purgedAt: now, updatedAt: now })
      .where(eq(workspaces.id, id)),
  ]);
  cache.delete(id);
}

// ---------- members ----------

export async function getMember(env: StoreEnv, params: { workspaceId: string; userId: string }): Promise<WorkspaceMember | null> {
  const row = await getDrizzleClient(env)
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, params.workspaceId), eq(workspaceMembers.userId, params.userId)))
    .get();
  return row ?? null;
}

export async function addMember(
  env: StoreEnv,
  params: { workspaceId: string; userId: string; position: WorkspacePosition; invitedBy?: string | null; scopes?: PermissionString[] },
): Promise<WorkspaceMember> {
  const now = Date.now();
  const row: WorkspaceMember = {
    workspaceId: params.workspaceId,
    userId: params.userId,
    position: params.position,
    scopes: params.scopes ?? getDefaultPermissionScopes(params.position),
    invitedBy: params.invitedBy ?? null,
    lastActiveAt: null,
    createdAt: now,
    updatedAt: now,
    lastEditedBy: params.invitedBy ?? params.userId,
  };
  await getDrizzleClient(env).insert(workspaceMembers).values(row).onConflictDoNothing();
  return (await getMember(env, params)) ?? row;
}

export async function updateMember(
  env: StoreEnv,
  params: { workspaceId: string; userId: string; position?: WorkspacePosition; scopes?: PermissionString[]; editedBy?: string },
): Promise<WorkspaceMember | null> {
  const patch: Partial<WorkspaceMember> = { updatedAt: Date.now() };
  if (params.position) {
    patch.position = params.position;
    patch.scopes = params.scopes ?? getDefaultPermissionScopes(params.position);
  } else if (params.scopes) patch.scopes = params.scopes;
  if (params.editedBy) patch.lastEditedBy = params.editedBy;
  const [row] = await getDrizzleClient(env)
    .update(workspaceMembers)
    .set(patch)
    .where(and(eq(workspaceMembers.workspaceId, params.workspaceId), eq(workspaceMembers.userId, params.userId)))
    .returning();
  return row ?? null;
}

export async function removeMember(env: StoreEnv, params: { workspaceId: string; userId: string }): Promise<boolean> {
  const rows = await getDrizzleClient(env)
    .delete(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, params.workspaceId), eq(workspaceMembers.userId, params.userId)))
    .returning({ userId: workspaceMembers.userId });
  return rows.length > 0;
}

// Last-active is a hint, not an audit log: written at most once per interval per member.
const LAST_ACTIVE_EVERY_MS = 10 * 60_000;
const lastActiveWrites = new Map<string, number>();

export async function touchMember(env: StoreEnv, member: Pick<WorkspaceMember, "workspaceId" | "userId" | "lastActiveAt">): Promise<void> {
  const now = Date.now();
  const key = `${member.workspaceId}:${member.userId}`;
  if (now - Math.max(member.lastActiveAt ?? 0, lastActiveWrites.get(key) ?? 0) < LAST_ACTIVE_EVERY_MS) return;
  lastActiveWrites.set(key, now);
  await getDrizzleClient(env)
    .update(workspaceMembers)
    .set({ lastActiveAt: now })
    .where(and(eq(workspaceMembers.workspaceId, member.workspaceId), eq(workspaceMembers.userId, member.userId)));
}

export interface MemberWithUser extends WorkspaceMember {
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

export async function listMembers(env: StoreEnv, workspaceId: string): Promise<MemberWithUser[]> {
  const rows = await getDrizzleClient(env)
    .select({ member: workspaceMembers, email: users.email, name: users.name, avatarUrl: users.avatarUrl })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(asc(workspaceMembers.createdAt));
  return rows.map(({ member, email, name, avatarUrl }) => ({ ...member, email, name, avatarUrl }));
}

export async function countMembers(env: StoreEnv, workspaceId: string): Promise<number> {
  return getDrizzleClient(env).$count(workspaceMembers, eq(workspaceMembers.workspaceId, workspaceId));
}

export interface Membership {
  workspace: WorkspaceRow;
  position: WorkspacePosition;
  lastActiveAt: number | null;
}

// Every live workspace a person belongs to, oldest membership first.
export async function listWorkspacesForUser(env: StoreEnv, userId: string): Promise<Membership[]> {
  const rows = await getDrizzleClient(env)
    .select({ workspace: workspaces, position: workspaceMembers.position, lastActiveAt: workspaceMembers.lastActiveAt })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.userId, userId), isNull(workspaces.deletedAt)))
    .orderBy(asc(workspaceMembers.createdAt));
  return rows;
}

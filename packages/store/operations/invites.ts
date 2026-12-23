import { Exception, newId } from "@loglane/core";
import { and, desc, eq } from "drizzle-orm";
import { randomToken, sha256Hex } from "../crypto";
import { getDrizzleClient, type StoreEnv } from "../d1";
import type { WorkspacePosition } from "../schemas/permissions";
import { type InviteStatus, invites } from "../schemas/workspaces";
import { normalizeEmail } from "./users";

export type InviteRow = typeof invites.$inferSelect;
// What leaves the store: never the token's hash.
export type Invite = Omit<InviteRow, "tokenHash">;

export const INVITE_TOKEN_PREFIX = "lla_";
export const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const strip = ({ tokenHash: _tokenHash, ...rest }: InviteRow): Invite => rest;

export const isInviteOpen = (invite: Pick<InviteRow, "status" | "expiresAt">, now = Date.now()) => invite.status === "pending" && invite.expiresAt > now;

// A pending invite to the same address and workspace is replaced, so re-inviting resends a fresh link.
export async function createInvite(
  env: StoreEnv,
  params: { workspaceId: string; email: string; position: WorkspacePosition; createdBy: string },
): Promise<{ invite: Invite; token: string }> {
  const email = normalizeEmail(params.email);
  const db = getDrizzleClient(env);
  const now = Date.now();
  await db
    .update(invites)
    .set({ status: "revoked", updatedAt: now, lastEditedBy: params.createdBy })
    .where(and(eq(invites.workspaceId, params.workspaceId), eq(invites.email, email), eq(invites.status, "pending")));
  const token = randomToken(INVITE_TOKEN_PREFIX, 32);
  const row: InviteRow = {
    id: newId("invite"),
    tokenHash: await sha256Hex(token),
    email,
    workspaceId: params.workspaceId,
    position: params.position,
    status: "pending",
    createdBy: params.createdBy,
    lastEditedBy: params.createdBy,
    acceptedBy: null,
    acceptedAt: null,
    expiresAt: now + INVITE_TTL_MS,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(invites).values(row);
  return { invite: strip(row), token };
}

export async function listInvites(env: StoreEnv, workspaceId: string, status: InviteStatus = "pending"): Promise<Invite[]> {
  const rows = await getDrizzleClient(env)
    .select()
    .from(invites)
    .where(and(eq(invites.workspaceId, workspaceId), eq(invites.status, status)))
    .orderBy(desc(invites.createdAt));
  return rows.map(strip);
}

export async function listInvitesByEmail(env: StoreEnv, email: string): Promise<Invite[]> {
  const rows = await getDrizzleClient(env)
    .select()
    .from(invites)
    .where(and(eq(invites.email, normalizeEmail(email)), eq(invites.status, "pending")))
    .orderBy(desc(invites.createdAt));
  return rows.map(strip);
}

export async function getInviteByToken(env: StoreEnv, token: string): Promise<Invite | null> {
  if (!token.startsWith(INVITE_TOKEN_PREFIX) || token.length > 128) return null;
  const row = await getDrizzleClient(env)
    .select()
    .from(invites)
    .where(eq(invites.tokenHash, await sha256Hex(token)))
    .get();
  return row ? strip(row) : null;
}

export async function getInvite(env: StoreEnv, params: { workspaceId: string; id: string }): Promise<Invite | null> {
  const row = await getDrizzleClient(env)
    .select()
    .from(invites)
    .where(and(eq(invites.workspaceId, params.workspaceId), eq(invites.id, params.id)))
    .get();
  return row ? strip(row) : null;
}

export async function revokeInvite(env: StoreEnv, params: { workspaceId: string; id: string; revokedBy: string }): Promise<void> {
  const rows = await getDrizzleClient(env)
    .update(invites)
    .set({ status: "revoked", updatedAt: Date.now(), lastEditedBy: params.revokedBy })
    .where(and(eq(invites.workspaceId, params.workspaceId), eq(invites.id, params.id), eq(invites.status, "pending")))
    .returning({ id: invites.id });
  if (!rows.length) throw new Exception(`No pending invite ${params.id}.`, 404);
}

export async function markInviteAccepted(env: StoreEnv, params: { id: string; userId: string }): Promise<void> {
  const now = Date.now();
  await getDrizzleClient(env)
    .update(invites)
    .set({ status: "accepted", acceptedBy: params.userId, acceptedAt: now, updatedAt: now, lastEditedBy: params.userId })
    .where(eq(invites.id, params.id));
}

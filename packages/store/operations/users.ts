import { newId } from "@loglane/core";
import { and, eq, gt, lt } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../d1";
import { type EmailCodePurpose, emailCodes, sessions, type UserSource, users } from "../schemas/users";

export type { EmailCodePurpose, UserSource } from "../schemas/users";

// What leaves the store: never the password hash.
export interface User {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  githubId: string | null;
  googleId: string | null;
  source: UserSource;
  emailVerified: boolean;
  hasPassword: boolean;
  createdAt: number;
}

type Row = typeof users.$inferSelect;
const toUser = (row: Row): User => ({
  id: row.id,
  email: row.email,
  name: row.name,
  avatarUrl: row.avatarUrl,
  githubId: row.githubId,
  googleId: row.googleId,
  source: row.source,
  emailVerified: row.emailVerified,
  hasPassword: row.password !== null,
  createdAt: row.createdAt,
});

// Emails are compared lowercased and trimmed: Ada@Example.com and ada@example.com are one person.
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export async function getUser(env: StoreEnv, id: string): Promise<User | null> {
  const row = await getDrizzleClient(env).select().from(users).where(eq(users.id, id)).get();
  return row ? toUser(row) : null;
}

export async function getUserByEmail(env: StoreEnv, email: string): Promise<User | null> {
  const row = await getDrizzleClient(env)
    .select()
    .from(users)
    .where(eq(users.email, normalizeEmail(email)))
    .get();
  return row ? toUser(row) : null;
}

export async function getUserByProvider(env: StoreEnv, provider: "github" | "google", providerId: string): Promise<User | null> {
  const column = provider === "github" ? users.githubId : users.googleId;
  const row = await getDrizzleClient(env).select().from(users).where(eq(column, providerId)).get();
  return row ? toUser(row) : null;
}

// The stored password hash, for sign-in only.
export async function getPasswordHash(env: StoreEnv, userId: string): Promise<string | null> {
  const row = await getDrizzleClient(env).select({ password: users.password }).from(users).where(eq(users.id, userId)).get();
  return row?.password ?? null;
}

export async function createUser(
  env: StoreEnv,
  params: {
    email: string;
    source: UserSource;
    emailVerified: boolean;
    name?: string | null;
    avatarUrl?: string | null;
    password?: string | null;
    githubId?: string | null;
    googleId?: string | null;
  },
): Promise<User> {
  const now = Date.now();
  const row: Row = {
    id: newId("user"),
    email: normalizeEmail(params.email),
    name: params.name ?? null,
    avatarUrl: params.avatarUrl ?? null,
    githubId: params.githubId ?? null,
    googleId: params.googleId ?? null,
    password: params.password ?? null,
    source: params.source,
    emailVerified: params.emailVerified,
    createdAt: now,
    updatedAt: now,
  };
  await getDrizzleClient(env).insert(users).values(row);
  return toUser(row);
}

export async function updateUser(
  env: StoreEnv,
  id: string,
  changes: Partial<{ name: string | null; avatarUrl: string | null; githubId: string | null; googleId: string | null; password: string | null; emailVerified: boolean }>,
): Promise<void> {
  await getDrizzleClient(env)
    .update(users)
    .set({ ...changes, updatedAt: Date.now() })
    .where(eq(users.id, id));
}

// ---------- sessions ----------

export async function createSessionRow(env: StoreEnv, params: { id: string; userId: string; expiresAt: number }): Promise<void> {
  await getDrizzleClient(env)
    .insert(sessions)
    .values({ ...params, createdAt: Date.now() });
}

// A live session and its user; an expired one is deleted on the way.
export async function getSessionWithUser(env: StoreEnv, id: string): Promise<{ expiresAt: number; user: User } | null> {
  const db = getDrizzleClient(env);
  const row = await db.select({ expiresAt: sessions.expiresAt, user: users }).from(sessions).innerJoin(users, eq(sessions.userId, users.id)).where(eq(sessions.id, id)).get();
  if (!row) return null;
  if (row.expiresAt <= Date.now()) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }
  return { expiresAt: row.expiresAt, user: toUser(row.user) };
}

export async function extendSession(env: StoreEnv, id: string, expiresAt: number): Promise<void> {
  await getDrizzleClient(env).update(sessions).set({ expiresAt }).where(eq(sessions.id, id));
}

export async function deleteSession(env: StoreEnv, id: string): Promise<void> {
  await getDrizzleClient(env).delete(sessions).where(eq(sessions.id, id));
}

// Signs a user out everywhere, e.g. after a password reset.
export async function deleteUserSessions(env: StoreEnv, userId: string): Promise<void> {
  const db = getDrizzleClient(env);
  await db.delete(sessions).where(eq(sessions.userId, userId));
  await db.delete(sessions).where(lt(sessions.expiresAt, Date.now()));
}

// ---------- email codes ----------

// Replaces the user's live code for this purpose.
export async function replaceEmailCode(env: StoreEnv, params: { userId: string; purpose: EmailCodePurpose; codeHash: string; expiresAt: number }): Promise<void> {
  const db = getDrizzleClient(env);
  await db.batch([
    db.delete(emailCodes).where(and(eq(emailCodes.userId, params.userId), eq(emailCodes.purpose, params.purpose))),
    db.insert(emailCodes).values({ id: newId("email_code"), ...params, attempts: 0, createdAt: Date.now() }),
  ]);
}

export async function getEmailCode(env: StoreEnv, userId: string, purpose: EmailCodePurpose): Promise<{ id: string; codeHash: string; attempts: number } | null> {
  const row = await getDrizzleClient(env)
    .select({ id: emailCodes.id, codeHash: emailCodes.codeHash, attempts: emailCodes.attempts })
    .from(emailCodes)
    .where(and(eq(emailCodes.userId, userId), eq(emailCodes.purpose, purpose), gt(emailCodes.expiresAt, Date.now())))
    .get();
  return row ?? null;
}

export async function countEmailCodeAttempt(env: StoreEnv, id: string, attempts: number): Promise<void> {
  await getDrizzleClient(env).update(emailCodes).set({ attempts }).where(eq(emailCodes.id, id));
}

export async function deleteEmailCode(env: StoreEnv, id: string): Promise<void> {
  await getDrizzleClient(env).delete(emailCodes).where(eq(emailCodes.id, id));
}

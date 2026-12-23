import { extractWorkspaceId } from "@loglane/core";
import * as logger from "@loglane/core/logger";
import type { ApiKey } from "@loglane/store/api-keys";
import type { StoreEnv } from "@loglane/store/d1";
import { getDefaultPermissionScopes, grantsPermission, type PermissionString } from "@loglane/store/permissions";
import { getMember, getWorkspace, touchMember, updateMember, type Workspace, type WorkspaceMember } from "@loglane/store/workspaces";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { RouteEnv } from "../routes/types";

// Works out which workspace the request is for, checks the
// caller is a member of it and holds every scope the route needs, and sets workspace, member and scopes.
//
// The workspace comes from the path (`{workspaceId}`, or any ws_… segment) for every method; a POST may
// name it in its JSON body instead, and naming two different ones is refused. With neither, an API key
// falls back to its own workspace. An API key never reaches another workspace.

// A caller outside a workspace must not be able to tell a workspace that exists from one that does not,
// so a missing workspace and a missing membership answer the same.
export const WORKSPACE_ACCESS_DENIED_DETAIL = "Workspace not found";
export const TENANT_CONFLICT_DETAIL = "Conflicting workspaceId in authorization";

async function workspaceFromBody(c: Context<RouteEnv>): Promise<string | undefined> {
  if (!(c.req.header("content-type") ?? "").includes("application/json")) return undefined;
  try {
    const body = await c.req.json<{ workspaceId?: unknown }>();
    return typeof body?.workspaceId === "string" ? body.workspaceId : undefined;
  } catch {
    return undefined;
  }
}

export async function resolveWorkspaceId(c: Context<RouteEnv>): Promise<{ workspaceId?: string; conflict?: true }> {
  // hono's decoded, routed path: the same value the handler reads.
  const fromPath = c.req.param("workspaceId") || extractWorkspaceId(c.req.path);
  if (c.req.method !== "POST") return { workspaceId: fromPath || c.req.query("workspaceId") || c.get("apiKey")?.workspaceId };
  const fromBody = await workspaceFromBody(c);
  if (fromPath && fromBody && fromPath !== fromBody) return { conflict: true };
  return { workspaceId: fromPath || fromBody || c.get("apiKey")?.workspaceId };
}

export const authorize = (scopes: PermissionString[], track = true) =>
  createMiddleware<RouteEnv>(async (c, next) => {
    const user = c.get("user");
    if (!user) return c.json({ message: "Unauthorized" }, 401);
    const apiKey = c.get("apiKey");

    const resolution = await resolveWorkspaceId(c);
    if (resolution.conflict) return c.json({ message: TENANT_CONFLICT_DETAIL }, 403);
    const workspaceId = resolution.workspaceId;
    if (!workspaceId) return c.json({ message: "Missing workspaceId in authorization" }, 403);
    if (apiKey && apiKey.workspaceId !== workspaceId) return c.json({ message: `Token is not authorized for workspace ${workspaceId}` }, 403);

    const check = await isAuthorisedForWorkspace(c.env, { workspaceId, userId: user.id, apiKey, scopes });
    if (check.error) return c.json({ message: check.detail }, 403);

    c.set("workspace", check.workspace);
    c.set("member", check.member);
    c.set("scopes", check.scopes);
    logger.tag("workspaceId", check.workspace.id);
    logger.tag("member", { userId: check.member.userId, position: check.member.position });

    if (track && !apiKey) c.executionCtx.waitUntil(touchMember(c.env, check.member).catch(() => {}));
    await next();
  });

type AuthorizationCheck = { error: true; detail: string } | { error: null; workspace: Workspace; member: WorkspaceMember; scopes: PermissionString[] };

export async function isAuthorisedForWorkspace(
  env: StoreEnv,
  params: { workspaceId: string; userId: string; apiKey: ApiKey | null; scopes: PermissionString[] },
): Promise<AuthorizationCheck> {
  const { workspaceId, userId, apiKey, scopes } = params;
  const [workspace, member] = await Promise.all([getWorkspace(env, workspaceId), getMember(env, { workspaceId, userId })]);
  if (!workspace || !member) return { error: true, detail: WORKSPACE_ACCESS_DENIED_DETAIL };

  // Every member self-heals to their position's default scopes (a union, so custom grants survive), so a
  // scope added later reaches existing members.
  let memberScopes = member.scopes;
  const missingDefaults = getDefaultPermissionScopes(member.position).filter((scope) => !memberScopes.includes(scope));
  if (missingDefaults.length) {
    memberScopes = Array.from(new Set([...memberScopes, ...missingDefaults]));
    await updateMember(env, { workspaceId, userId, scopes: memberScopes });
  }

  // An API key holds what it was given, never more than its owner holds now.
  const actorScopes = apiKey ? apiKey.scopes.filter((scope) => memberScopes.includes(scope)) : memberScopes;
  const missing = scopes.filter((scope) => !grantsPermission(actorScopes, scope));
  if (missing.length) return { error: true, detail: `${apiKey ? apiKey.id : userId} is not authorized to perform ${missing.join(", ")}` };

  return { error: null, workspace, member: { ...member, scopes: memberScopes }, scopes: actorScopes };
}

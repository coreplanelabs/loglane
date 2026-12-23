import type { Context } from "hono";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { Exception, isValidSlug, MAX_WORKSPACE_NAME_LENGTH, MIN_WORKSPACE_NAME_LENGTH } from "@loglane/core";
import { getUserStub } from "@loglane/durable-users/stub";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { createApiKey, deleteApiKey, getApiKey, listApiKeys, renameApiKey } from "@loglane/store/api-keys";
import { createInvite, getInvite, getInviteByToken, listInvites, revokeInvite } from "@loglane/store/invites";
import {
  ALL_PERMISSIONS,
  getDefaultPermissionScopes,
  isAtLeastPosition,
  isPermissionString,
  PermissionScopes,
  type PermissionString,
  workspacePositions,
} from "@loglane/store/permissions";
import { createTelemetryToken, listTelemetryTokens, renameTelemetryToken, revokeTelemetryToken } from "@loglane/store/telemetry-tokens";
import { getUser } from "@loglane/store/users";
import {
  getMember,
  getWorkspaceBySlug,
  listMembers,
  listWorkspacesForUser,
  removeMember,
  softDeleteWorkspace,
  updateMember,
  updateWorkspace,
  type Workspace,
} from "@loglane/store/workspaces";
import { sendInviteEmail } from "../auth-emails";
import { createWorkspaceForUser, type EventSource, joinWithInvite } from "../domains/workspaces";
import { changedFields, emitEvent, emitEvents, type EventInput, requestActor, requestEventContext, requestOrigin } from "../events";
import { deleteWorkspaceIcon, ICON_TYPES, MAX_ICON_BYTES, putWorkspaceIcon, readWorkspaceIcon } from "../workspace-icon";
import { body, errors, json, ok, workspaceAnd, workspaceParam } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// The request's origin, actor and context, for the lifecycle events domains/workspaces.ts emits.
const eventSource = (c: Context<RouteEnv>): EventSource => ({ origin: requestOrigin(c), context: requestEventContext(c), actor: requestActor(c) });

// Workspaces, their members, invites, API keys and ingest tokens: everything tenancy keeps in D1.
// /api/v1/* is authenticated in app.ts; each route here adds authorize(scopes) or sessionOnly.

const zPosition = z.enum(workspacePositions);
const zName = z.string().trim().min(MIN_WORKSPACE_NAME_LENGTH).max(MAX_WORKSPACE_NAME_LENGTH);
const zSlug = z.string().trim().toLowerCase().refine(isValidSlug, "A slug is 3 to 64 lowercase letters, digits, - and _, and not a word the app uses (settings, login…).");

const zWorkspace = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  domain: z.string().nullable(),
  autoJoinEnabled: z.boolean(),
  ownerId: z.string(),
  createdBy: z.string(),
  lastEditedBy: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  // When the icon last changed (its URL is /api/v1/workspaces/{id}/icon?v=<this>); null without one.
  iconUpdatedAt: z.number().nullable(),
});
const toApiWorkspace = (w: Workspace): z.infer<typeof zWorkspace> => ({
  id: w.id,
  slug: w.slug,
  name: w.name,
  description: w.description,
  domain: w.domain,
  autoJoinEnabled: w.autoJoinEnabledAt !== null,
  ownerId: w.ownerId,
  createdBy: w.createdBy,
  lastEditedBy: w.lastEditedBy,
  createdAt: w.createdAt,
  updatedAt: w.updatedAt,
  iconUpdatedAt: w.iconUpdatedAt,
});
const zMembership = zWorkspace.extend({ position: zPosition });

const zMember = z.object({
  userId: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  position: zPosition,
  scopes: z.array(z.string()),
  invitedBy: z.string().nullable(),
  lastActiveAt: z.number().nullable(),
  createdAt: z.number(),
});

const zInvite = z.object({
  id: z.string(),
  email: z.string(),
  position: zPosition,
  status: z.string(),
  createdBy: z.string(),
  lastEditedBy: z.string(),
  expiresAt: z.number(),
  createdAt: z.number(),
});

const zApiKey = z.object({
  id: z.string(),
  name: z.string(),
  hint: z.string(),
  workspaceId: z.string(),
  ownerId: z.string(),
  scopes: z.array(z.string()),
  createdBy: z.string(),
  lastEditedBy: z.string(),
  lastActiveAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const zCreatedWorkspace = zMembership.extend({
  apiKey: z.string().optional().describe("A new API key (llk_…) for this workspace, acting as you with all your scopes. Shown once; absent with `createApiKey: false`"),
  apiKeyId: z.string().optional(),
});

const zTelemetryToken = z.object({
  id: z.string(),
  name: z.string(),
  hint: z.string(),
  workspaceId: z.string(),
  createdBy: z.string(),
  lastEditedBy: z.string(),
  lastUsedAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const zTokenName = z.object({ name: z.string().trim().min(1).max(128) });

function appUrl(env: RouteEnv["Bindings"]): string {
  return (env.APP_URL ?? `https://${env.LOGLANE_DOMAIN}`).replace(/\/+$/, "");
}

export function registerWorkspaceRoutes(app: OpenAPIHono<RouteEnv>, { authorize, sessionOnly }: RouteAuth) {
  // ---------- workspaces ----------

  app.openapi(
    createRoute({
      operationId: "workspaces.list",
      method: "get",
      path: "/api/v1/workspaces",
      tags: ["Workspaces"],
      summary: "List the workspaces you belong to",
      description: "With an API key, only the key's own workspace.",
      security: [{ apiKey: [] }],
      responses: { 200: json(z.object({ workspaces: z.array(zMembership) }), "Workspaces"), ...errors },
    }),
    async (c) => {
      const apiKey = c.get("apiKey");
      const memberships = (await listWorkspacesForUser(c.env, c.get("user").id)).filter((m) => !apiKey || m.workspace.id === apiKey.workspaceId);
      return c.json({ workspaces: memberships.map((m) => ({ ...toApiWorkspace(m.workspace), position: m.position })) }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "workspaces.bySlug",
      method: "get",
      path: "/api/v1/workspaces/by-slug/{slug}",
      tags: ["Workspaces"],
      summary: "Find one of your workspaces by its slug",
      security: [{ apiKey: [] }],
      request: { params: z.object({ slug: z.string().min(1).max(64) }) },
      responses: { 200: json(zMembership, "Workspace"), ...errors },
    }),
    async (c) => {
      const workspace = await getWorkspaceBySlug(c.env, c.req.valid("param").slug);
      const apiKey = c.get("apiKey");
      const member = workspace ? await getMember(c.env, { workspaceId: workspace.id, userId: c.get("user").id }) : null;
      if (!workspace || !member || (apiKey && apiKey.workspaceId !== workspace.id)) throw new Exception("Workspace not found", 404);
      return c.json({ ...toApiWorkspace(workspace), position: member.position }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "workspaces.create",
      method: "post",
      path: "/api/v1/workspaces",
      tags: ["Workspaces"],
      summary: "Create a workspace; you are its owner",
      description: "The answer carries an API key for the workspace in `apiKey`, so an agent can go on with it at once. Send `createApiKey: false` to get none.",
      middleware: [sessionOnly],
      request: body(z.object({ name: zName, slug: zSlug.optional(), description: z.string().max(1000).nullish(), createApiKey: z.boolean().default(true) })),
      responses: { 201: json(zCreatedWorkspace, "Workspace"), ...errors, 409: { description: "The slug is taken (`code: slug_conflict`)" } },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const workspace = await createWorkspaceForUser(
        c.env,
        c.get("user"),
        { name: input.name, slug: input.slug ?? input.name, description: input.description },
        { ...eventSource(c), createdAs: "manual" },
      );
      const membership = { ...toApiWorkspace(workspace), position: "owner" as const };
      if (!input.createApiKey) return c.json(membership, 201);
      const { apiKey, secret } = await createApiKey(c.env, {
        workspaceId: workspace.id,
        ownerId: c.get("user").id,
        name: "Created with the workspace",
        scopes: getDefaultPermissionScopes("owner"),
      });
      void emitEvent(c, { workspaceId: workspace.id, type: "api_key.created", resource: { type: "api_key", id: apiKey.id }, data: { key: apiKey } });
      return c.json({ ...membership, apiKey: secret, apiKeyId: apiKey.id }, 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "workspaces.get",
      method: "get",
      path: "/api/v1/workspaces/{workspaceId}",
      tags: ["Workspaces"],
      summary: "Get a workspace",
      security: [{ apiKey: [] }],
      middleware: [authorize([PermissionScopes.WORKSPACES_READ])],
      request: { params: workspaceParam },
      responses: { 200: json(zMembership, "Workspace"), ...errors },
    }),
    async (c) => c.json({ ...toApiWorkspace(c.get("workspace")), position: c.get("member").position }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "workspaces.update",
      method: "patch",
      path: "/api/v1/workspaces/{workspaceId}",
      tags: ["Workspaces"],
      summary: "Rename a workspace or change its slug, description or company domain",
      description: "With a domain and `autoJoinEnabled`, people who sign up with an address at the domain join as members.",
      middleware: [authorize([PermissionScopes.WORKSPACES_WRITE])],
      request: {
        params: workspaceParam,
        ...body(
          z.object({
            name: zName.optional(),
            slug: zSlug.optional(),
            description: z.string().max(1000).nullish(),
            domain: z.string().trim().toLowerCase().max(253).nullish(),
            autoJoinEnabled: z.boolean().optional(),
          }),
        ),
      },
      responses: { 200: json(zMembership, "Workspace"), ...errors, 409: { description: "The slug is taken (`code: slug_conflict`)" } },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const user = c.get("user");
      if (input.domain && input.domain !== c.get("workspace").domain) {
        const domain = input.domain.toLowerCase();
        if (domain !== user.email.split("@")[1]?.toLowerCase()) throw new Exception("The company domain must be the domain of your own email address.", 400);
      }
      const previous = c.get("workspace");
      const workspace = await updateWorkspace(c.env, previous.id, { ...input, editedBy: user.id });
      const resource = { type: "workspace", id: workspace.id } as const;
      const events: EventInput[] = [{ type: "workspace.updated", resource, data: { workspace, previous, changes: changedFields(previous, workspace) } }];
      if (workspace.domain && workspace.domain !== previous.domain) {
        events.push({ type: "workspace_domain.claimed", resource, data: { workspace, domain: workspace.domain, autoJoin: Boolean(workspace.autoJoinEnabledAt) } });
      }
      if (previous.domain && previous.domain !== workspace.domain) events.push({ type: "workspace_domain.released", resource, data: { workspace, domain: previous.domain } });
      void emitEvents(c, events);
      return c.json({ ...toApiWorkspace(workspace), position: c.get("member").position }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "workspaces.delete",
      method: "delete",
      path: "/api/v1/workspaces/{workspaceId}",
      tags: ["Workspaces"],
      summary: "Delete a workspace (owner only)",
      description: "Everything in it stops at once; its data is purged after 60 days.",
      middleware: [sessionOnly, authorize([PermissionScopes.WORKSPACES_DELETE])],
      request: { params: workspaceParam },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const workspace = c.get("workspace");
      if (workspace.ownerId !== c.get("user").id) throw new Exception("Only the workspace's owner can delete it.", 403);
      const deleted = await softDeleteWorkspace(c.env, workspace.id, c.get("user").id);
      await getWorkspaceStub(c.env, workspace.id).markDeleted(deleted.deletedAt ?? Date.now());
      void emitEvent(c, { type: "workspace.deleted", resource: { type: "workspace", id: workspace.id }, data: { workspace: deleted } });
      return c.json({ ok: true as const }, 200);
    },
  );

  // The app calls this when someone opens a workspace, so the next sign-in lands them back in it.
  app.openapi(
    createRoute({
      operationId: "workspaces.visit",
      method: "post",
      path: "/api/v1/workspaces/{workspaceId}/visit",
      tags: ["Workspaces"],
      summary: "Record that you opened a workspace",
      middleware: [authorize([PermissionScopes.WORKSPACES_READ])],
      request: { params: workspaceParam },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const user = c.get("user");
      const stub = getUserStub(c.env, user.id);
      const workspace = c.get("workspace");
      c.executionCtx.waitUntil(Promise.all([stub.init(user.id), stub.recordWorkspaceVisit(workspace.id)]).catch(() => {}));
      void emitEvent(c, { type: "workspace.visited", resource: { type: "workspace", id: workspace.id }, data: { workspace } });
      return c.json({ ok: true as const }, 200);
    },
  );

  // ---------- icon ----------

  app.openapi(
    createRoute({
      operationId: "workspaces.icon.get",
      method: "get",
      path: "/api/v1/workspaces/{workspaceId}/icon",
      tags: ["Workspaces"],
      summary: "The workspace's icon",
      description: "The image itself. 404 when the workspace has none (the app then shows its initial).",
      middleware: [authorize([PermissionScopes.WORKSPACES_READ])],
      request: { params: workspaceParam },
      responses: { 200: { description: "The image" }, ...errors },
    }),
    async (c) => {
      const icon = await readWorkspaceIcon(c.env, c.get("workspace").id);
      if (!icon) throw new Exception("This workspace has no icon.", 404);
      // The app adds ?v=<iconUpdatedAt>, so a new icon has a new URL and this one can be kept.
      return c.body(icon.body, 200, { "content-type": icon.contentType, "cache-control": "private, max-age=86400" }) as never;
    },
  );

  app.openapi(
    createRoute({
      operationId: "workspaces.icon.set",
      method: "put",
      path: "/api/v1/workspaces/{workspaceId}/icon",
      tags: ["Workspaces"],
      summary: "Upload the workspace's icon",
      description: `Send the image as the request body with its Content-Type (PNG, JPEG, WebP, GIF or ICO), at most ${MAX_ICON_BYTES / 1024 / 1024} MB.`,
      middleware: [authorize([PermissionScopes.WORKSPACES_WRITE])],
      request: { params: workspaceParam },
      responses: { 200: json(zMembership, "Workspace"), ...errors },
    }),
    async (c) => {
      const contentType = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      if (!(ICON_TYPES as readonly string[]).includes(contentType)) throw new Exception("Upload a PNG, JPEG, WebP, GIF or ICO image.", 400);
      const bytes = await c.req.arrayBuffer();
      if (bytes.byteLength === 0) throw new Exception("The image is empty.", 400);
      if (bytes.byteLength > MAX_ICON_BYTES) throw new Exception("The image is larger than 1 MB.", 400);
      const workspace = c.get("workspace");
      await putWorkspaceIcon(c.env, workspace.id, bytes, contentType);
      const updated = await updateWorkspace(c.env, workspace.id, { editedBy: c.get("user").id });
      void emitEvent(c, {
        type: "workspace_avatar.updated",
        resource: { type: "workspace", id: workspace.id },
        data: { workspace: updated, source: "upload", contentType, bytes: bytes.byteLength },
      });
      return c.json({ ...toApiWorkspace(updated), position: c.get("member").position }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "workspaces.icon.delete",
      method: "delete",
      path: "/api/v1/workspaces/{workspaceId}/icon",
      tags: ["Workspaces"],
      summary: "Remove the workspace's icon",
      middleware: [authorize([PermissionScopes.WORKSPACES_WRITE])],
      request: { params: workspaceParam },
      responses: { 200: json(zMembership, "Workspace"), ...errors },
    }),
    async (c) => {
      const workspace = c.get("workspace");
      await deleteWorkspaceIcon(c.env, workspace.id);
      const updated = await updateWorkspace(c.env, workspace.id, { editedBy: c.get("user").id });
      void emitEvent(c, { type: "workspace_avatar.deleted", resource: { type: "workspace", id: workspace.id }, data: { workspace: updated } });
      return c.json({ ...toApiWorkspace(updated), position: c.get("member").position }, 200);
    },
  );

  // ---------- members ----------

  app.openapi(
    createRoute({
      operationId: "members.list",
      method: "get",
      path: "/api/v1/members/{workspaceId}",
      tags: ["Members"],
      summary: "List a workspace's members",
      security: [{ apiKey: [] }],
      middleware: [authorize([PermissionScopes.WORKSPACE_MEMBERS_READ])],
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ members: z.array(zMember) }), "Members"), ...errors },
    }),
    async (c) => c.json({ members: await listMembers(c.env, c.get("workspace").id) }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "members.update",
      method: "patch",
      path: "/api/v1/members/{workspaceId}/{userId}",
      tags: ["Members"],
      summary: "Change a member's position",
      description: "Nobody can change the owner's position, and only the owner can make someone an admin.",
      middleware: [authorize([PermissionScopes.WORKSPACE_MEMBERS_WRITE])],
      request: { params: workspaceAnd({ userId: z.string() }), ...body(z.object({ position: z.enum(["admin", "member"]) })) },
      responses: { 200: json(z.object({ ok: z.literal(true) }), "Changed"), ...errors },
    }),
    async (c) => {
      const { workspaceId, userId } = c.req.valid("param");
      const { position } = c.req.valid("json");
      const workspace = c.get("workspace");
      if (userId === workspace.ownerId) throw new Exception("The owner's position cannot change.", 403);
      if (position === "admin" && c.get("member").position !== "owner") throw new Exception("Only the owner can make someone an admin.", 403);
      const before = await getMember(c.env, { workspaceId, userId });
      const member = before ? await updateMember(c.env, { workspaceId, userId, position, editedBy: c.get("user").id }) : null;
      if (!before || !member) throw new Exception(`No member ${userId}.`, 404);
      void emitEvent(c, { type: "workspace_member.updated", resource: { type: "workspace_member", id: userId }, data: { member, previousPosition: before.position } });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "members.remove",
      method: "delete",
      path: "/api/v1/members/{workspaceId}/{userId}",
      tags: ["Members"],
      summary: "Remove a member, or leave the workspace",
      description: "Anyone may remove themselves except the owner. Removing someone else needs workspace_members:delete, and an admin cannot remove another admin.",
      middleware: [authorize([PermissionScopes.WORKSPACE_MEMBERS_READ])],
      request: { params: workspaceAnd({ userId: z.string() }) },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { workspaceId, userId } = c.req.valid("param");
      const workspace = c.get("workspace");
      const me = c.get("member");
      if (userId === workspace.ownerId) throw new Exception("The owner cannot leave or be removed. Delete the workspace instead.", 403);
      if (userId !== me.userId) {
        if (!c.get("scopes").includes(PermissionScopes.WORKSPACE_MEMBERS_DELETE)) throw new Exception("You cannot remove members.", 403);
        const target = await getMember(c.env, { workspaceId, userId });
        if (!target) throw new Exception(`No member ${userId}.`, 404);
        if (target.position === "admin" && me.position !== "owner") throw new Exception("Only the owner can remove an admin.", 403);
      }
      const member = userId === me.userId ? me : await getMember(c.env, { workspaceId, userId });
      await removeMember(c.env, { workspaceId, userId });
      if (member) {
        void emitEvent(c, {
          type: "workspace_member.deleted",
          resource: { type: "workspace_member", id: userId },
          data: { member, reason: userId === me.userId ? "left" : "removed" },
        });
      }
      return c.json({ ok: true as const }, 200);
    },
  );

  // ---------- invites ----------

  // Registered before /{workspaceId} so "accept" is not read as a workspace id.
  app.openapi(
    createRoute({
      operationId: "invites.accept",
      method: "post",
      path: "/api/v1/invites/accept",
      tags: ["Invites"],
      summary: "Accept an invite sent to your email address",
      middleware: [sessionOnly],
      request: body(z.object({ token: z.string().min(1).max(256) })),
      responses: { 200: json(zMembership, "The workspace you joined"), ...errors },
    }),
    async (c) => {
      const invite = await getInviteByToken(c.env, c.req.valid("json").token);
      const user = await getUser(c.env, c.get("user").id);
      if (!invite || !user) throw new Exception("This invite is no longer valid.", 404);
      if (invite.email !== user.email) throw new Exception(`This invite is for ${invite.email}. Sign in with that address to accept it.`, 403);
      const workspace = await joinWithInvite(c.env, user, invite, eventSource(c));
      if (!workspace) throw new Exception("This invite is no longer valid.", 404);
      return c.json({ ...toApiWorkspace(workspace), position: invite.position }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "invites.list",
      method: "get",
      path: "/api/v1/invites/{workspaceId}",
      tags: ["Invites"],
      summary: "List pending invites",
      security: [{ apiKey: [] }],
      middleware: [authorize([PermissionScopes.WORKSPACE_MEMBERS_READ])],
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ invites: z.array(zInvite) }), "Invites"), ...errors },
    }),
    async (c) => c.json({ invites: await listInvites(c.env, c.get("workspace").id) }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "invites.create",
      method: "post",
      path: "/api/v1/invites/{workspaceId}",
      tags: ["Invites"],
      summary: "Invite someone by email",
      description: "Emails a link that works for 14 days; the response carries it too, to pass on by hand. Inviting the same address again replaces the old link.",
      middleware: [authorize([PermissionScopes.WORKSPACE_MEMBERS_WRITE])],
      request: { params: workspaceParam, ...body(z.object({ email: z.string().trim().email().max(320), position: z.enum(["admin", "member"]).default("member") })) },
      responses: { 201: json(z.object({ invite: zInvite, url: z.string(), emailed: z.boolean() }), "Invite"), ...errors },
    }),
    async (c) => {
      const { email, position } = c.req.valid("json");
      const workspace = c.get("workspace");
      const user = c.get("user");
      if (position === "admin" && !isAtLeastPosition(c.get("member").position, "owner")) throw new Exception("Only the owner can invite admins.", 403);
      const existing = (await listMembers(c.env, workspace.id)).find((m) => m.email === email.toLowerCase());
      if (existing) throw new Exception(`${email} is already a member.`, 409);
      const { invite, token } = await createInvite(c.env, { workspaceId: workspace.id, email, position, createdBy: user.id });
      const url = `${appUrl(c.env)}/signup?invite=${encodeURIComponent(token)}`;
      const emailed = await sendInviteEmail(c.env, { to: invite.email, workspaceName: workspace.name, inviterName: user.name ?? user.email, url });
      void emitEvent(c, { type: "invite.created", resource: { type: "invite", id: invite.id }, data: { invite, emailed } });
      return c.json({ invite, url, emailed }, 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "invites.revoke",
      method: "delete",
      path: "/api/v1/invites/{workspaceId}/{id}",
      tags: ["Invites"],
      summary: "Revoke a pending invite",
      middleware: [authorize([PermissionScopes.WORKSPACE_MEMBERS_DELETE])],
      request: { params: workspaceAnd({ id: z.string() }) },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { workspaceId, id } = c.req.valid("param");
      const invite = await getInvite(c.env, { workspaceId, id });
      await revokeInvite(c.env, { workspaceId, id, revokedBy: c.get("user").id });
      if (invite) void emitEvent(c, { type: "invite.deleted", resource: { type: "invite", id }, data: { invite: { ...invite, status: "revoked" } } });
      return c.json({ ok: true as const }, 200);
    },
  );

  // Public: what an invite link is for, so the sign-up page can say who invited whom to where.
  app.get("/api/auth/invites/:token", async (c) => {
    const invite = await getInviteByToken(c.env, c.req.param("token"));
    if (invite?.status !== "pending" || invite.expiresAt <= Date.now()) return c.json({ message: "This invite is no longer valid." }, 404);
    const [{ getWorkspace }, inviter] = await Promise.all([import("@loglane/store/workspaces"), getUser(c.env, invite.createdBy)]);
    const workspace = await getWorkspace(c.env, invite.workspaceId);
    if (!workspace) return c.json({ message: "This invite is no longer valid." }, 404);
    void emitEvent(c, { workspaceId: workspace.id, type: "invite.link_resolved", resource: { type: "invite", id: invite.id }, data: { invite, signedIn: false } });
    return c.json({ email: invite.email, workspace: { name: workspace.name, slug: workspace.slug }, inviter: inviter?.name ?? inviter?.email ?? null });
  });

  // ---------- API keys ----------

  const canSeeAllKeys = (scopes: PermissionString[], position: string) => isAtLeastPosition(position as "member", "admin") && scopes.includes(PermissionScopes.API_KEYS_READ);

  app.openapi(
    createRoute({
      operationId: "apiKeys.list",
      method: "get",
      path: "/api/v1/api-keys/{workspaceId}",
      tags: ["API keys"],
      summary: "List API keys",
      description: "Members see their own keys; admins and the owner see everyone's.",
      middleware: [sessionOnly, authorize([PermissionScopes.API_KEYS_READ])],
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ apiKeys: z.array(zApiKey) }), "API keys"), ...errors },
    }),
    async (c) => {
      const member = c.get("member");
      const all = canSeeAllKeys(c.get("scopes"), member.position);
      return c.json({ apiKeys: await listApiKeys(c.env, { workspaceId: c.get("workspace").id, ownerId: all ? undefined : member.userId }) }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "apiKeys.create",
      method: "post",
      path: "/api/v1/api-keys/{workspaceId}",
      tags: ["API keys"],
      summary: "Create an API key for this workspace",
      description: "The key acts as you, within this workspace. `scopes` defaults to all of yours and can never exceed them. The secret is in the response only.",
      middleware: [sessionOnly, authorize([PermissionScopes.API_KEYS_WRITE])],
      request: { params: workspaceParam, ...body(zTokenName.extend({ scopes: z.array(z.string()).optional() })) },
      responses: { 201: json(z.object({ apiKey: zApiKey, secret: z.string() }), "API key"), ...errors },
    }),
    async (c) => {
      const { name, scopes } = c.req.valid("json");
      const held = c.get("scopes");
      const requested = scopes ?? held;
      const unknown = requested.filter((scope) => !isPermissionString(scope));
      if (unknown.length) throw new Exception(`Unknown scopes: ${unknown.join(", ")}. Known: ${ALL_PERMISSIONS.join(", ")}.`, 400);
      const beyond = requested.filter((scope) => !held.includes(scope as PermissionString));
      if (beyond.length) throw new Exception(`You cannot give a key scopes you do not hold: ${beyond.join(", ")}.`, 403);
      const created = await createApiKey(c.env, { workspaceId: c.get("workspace").id, ownerId: c.get("user").id, name, scopes: requested as PermissionString[] });
      void emitEvent(c, { type: "api_key.created", resource: { type: "api_key", id: created.apiKey.id }, data: { key: created.apiKey } });
      return c.json(created, 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "apiKeys.rename",
      method: "patch",
      path: "/api/v1/api-keys/{workspaceId}/{id}",
      tags: ["API keys"],
      summary: "Rename an API key",
      middleware: [sessionOnly, authorize([PermissionScopes.API_KEYS_WRITE])],
      request: { params: workspaceAnd({ id: z.string() }), ...body(zTokenName) },
      responses: { 200: json(zApiKey, "API key"), ...errors },
    }),
    async (c) => {
      const { workspaceId, id } = c.req.valid("param");
      const key = await getApiKey(c.env, { workspaceId, id });
      if (!key || (key.ownerId !== c.get("user").id && !canSeeAllKeys(c.get("scopes"), c.get("member").position))) throw new Exception(`No API key ${id}.`, 404);
      const renamed = await renameApiKey(c.env, { workspaceId, id, name: c.req.valid("json").name, editedBy: c.get("user").id });
      if (!renamed) throw new Exception(`No API key ${id}.`, 404);
      if (renamed) void emitEvent(c, { type: "api_key.updated", resource: { type: "api_key", id }, data: { key: renamed } });
      return c.json(renamed, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "apiKeys.delete",
      method: "delete",
      path: "/api/v1/api-keys/{workspaceId}/{id}",
      tags: ["API keys"],
      summary: "Revoke an API key",
      description: "Your own keys, or anyone's for admins and the owner. It stops working within a minute.",
      middleware: [sessionOnly, authorize([PermissionScopes.API_KEYS_DELETE])],
      request: { params: workspaceAnd({ id: z.string() }) },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { workspaceId, id } = c.req.valid("param");
      const key = await getApiKey(c.env, { workspaceId, id });
      if (!key || (key.ownerId !== c.get("user").id && !canSeeAllKeys(c.get("scopes"), c.get("member").position))) throw new Exception(`No API key ${id}.`, 404);
      await deleteApiKey(c.env, { workspaceId, id, deletedBy: c.get("user").id });
      if (key) void emitEvent(c, { type: "api_key.deleted", resource: { type: "api_key", id }, data: { key } });
      return c.json({ ok: true as const }, 200);
    },
  );

  // ---------- ingest tokens ----------

  app.openapi(
    createRoute({
      operationId: "telemetryTokens.list",
      method: "get",
      path: "/api/v1/telemetry-tokens/{workspaceId}",
      tags: ["Ingest tokens"],
      summary: "List ingest tokens",
      security: [{ apiKey: [] }],
      middleware: [authorize([PermissionScopes.TELEMETRY_TOKENS_READ])],
      request: { params: workspaceParam },
      responses: { 200: json(z.object({ tokens: z.array(zTelemetryToken) }), "Ingest tokens"), ...errors },
    }),
    async (c) => c.json({ tokens: await listTelemetryTokens(c.env, c.get("workspace").id) }, 200),
  );

  app.openapi(
    createRoute({
      operationId: "telemetryTokens.create",
      method: "post",
      path: "/api/v1/telemetry-tokens/{workspaceId}",
      tags: ["Ingest tokens"],
      summary: "Create an ingest token",
      description: "Events sent with it land in this workspace. The secret is in the response only.",
      security: [{ apiKey: [] }],
      middleware: [authorize([PermissionScopes.TELEMETRY_TOKENS_WRITE])],
      request: { params: workspaceParam, ...body(zTokenName) },
      responses: { 201: json(z.object({ token: zTelemetryToken, secret: z.string() }), "Ingest token"), ...errors },
    }),
    async (c) => {
      const created = await createTelemetryToken(c.env, { workspaceId: c.get("workspace").id, name: c.req.valid("json").name, createdBy: c.get("user").id });
      void emitEvent(c, { type: "telemetry_token.created", resource: { type: "telemetry_token", id: created.token.id }, data: { token: created.token } });
      return c.json(created, 201);
    },
  );

  app.openapi(
    createRoute({
      operationId: "telemetryTokens.rename",
      method: "patch",
      path: "/api/v1/telemetry-tokens/{workspaceId}/{id}",
      tags: ["Ingest tokens"],
      summary: "Rename an ingest token",
      security: [{ apiKey: [] }],
      middleware: [authorize([PermissionScopes.TELEMETRY_TOKENS_WRITE])],
      request: { params: workspaceAnd({ id: z.string() }), ...body(zTokenName) },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { workspaceId, id } = c.req.valid("param");
      if (!(await renameTelemetryToken(c.env, { workspaceId, id, name: c.req.valid("json").name, editedBy: c.get("user").id }))) throw new Exception(`No ingest token ${id}.`, 404);
      const token = (await listTelemetryTokens(c.env, workspaceId)).find((entry) => entry.id === id);
      if (token) void emitEvent(c, { type: "telemetry_token.updated", resource: { type: "telemetry_token", id }, data: { token } });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "telemetryTokens.revoke",
      method: "delete",
      path: "/api/v1/telemetry-tokens/{workspaceId}/{id}",
      tags: ["Ingest tokens"],
      summary: "Revoke an ingest token",
      description: "It stops taking events within a minute.",
      security: [{ apiKey: [] }],
      middleware: [authorize([PermissionScopes.TELEMETRY_TOKENS_DELETE])],
      request: { params: workspaceAnd({ id: z.string() }) },
      responses: { 200: ok, ...errors },
    }),
    async (c) => {
      const { workspaceId, id } = c.req.valid("param");
      const token = (await listTelemetryTokens(c.env, workspaceId)).find((entry) => entry.id === id);
      if (!(await revokeTelemetryToken(c.env, { workspaceId, id, revokedBy: c.get("user").id }))) throw new Exception(`No ingest token ${id}.`, 404);
      if (token) void emitEvent(c, { type: "telemetry_token.deleted", resource: { type: "telemetry_token", id }, data: { token } });
      return c.json({ ok: true as const }, 200);
    },
  );
}

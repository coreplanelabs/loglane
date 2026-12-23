import { emailDomain, isPersonalDomain, workspaceIdentityFromUser } from "@loglane/core";
import * as logger from "@loglane/core/logger";
import { getUserStub } from "@loglane/durable-users/stub";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { isInviteOpen, listInvitesByEmail, markInviteAccepted, type Invite } from "@loglane/store/invites";
import type { User } from "@loglane/store/users";
import {
  addMember,
  createWorkspace,
  getMember,
  getWorkspace,
  getWorkspaceByDomain,
  listWorkspacesForUser,
  markWorkspaceInitialised,
  type Workspace,
} from "@loglane/store/workspaces";
import type { Actor, InternalEventContext, InternalEventOrigin } from "@loglane/internal-events";
import type { Bindings } from "../bindings";
import { emitSystemEvent, emitSystemEvents } from "../events";
import { setWorkspaceIconFromDomain } from "../workspace-icon";

// Workspace lifecycle: creating, joining and deleting one, and where a person lands after signing in.

type Env = Bindings;
type Person = Pick<User, "id" | "email" | "name" | "emailVerified">;

// Who caused a lifecycle change and from where, for its internal events. The person is the actor; a route
// passes its request's origin and context, and anything else (tests, scripts) gets the defaults.
export type EventSource = { origin?: InternalEventOrigin; context?: InternalEventContext; actor?: Actor };

function personActor(user: Pick<User, "id" | "email"> & { name?: string | null }): Actor {
  return { type: "user", id: user.id, email: user.email, name: user.name ?? null };
}

function sourced(user: Pick<User, "id" | "email"> & { name?: string | null }, source: EventSource) {
  return { origin: source.origin ?? "web", actor: source.actor ?? personActor(user), ...(source.context ? { context: source.context } : {}) } as const;
}

// The row in D1, the owner's membership, then the workspace's Durable Object, which records its id.
// Someone with a work address gets the company's favicon as the workspace's icon.
export async function createWorkspaceForUser(
  env: Env,
  user: Pick<User, "id" | "email"> & { name?: string | null },
  params: { name: string; slug: string; description?: string | null },
  source: EventSource & { createdAs?: "signup" | "manual" } = {},
): Promise<Workspace> {
  const workspace = await createWorkspace(env, { ...params, ownerId: user.id });
  const member = await addMember(env, { workspaceId: workspace.id, userId: user.id, position: "owner" });
  await initialiseWorkspace(env, workspace);
  const by = sourced(user, source);
  await emitSystemEvents(env, [
    { ...by, workspaceId: workspace.id, type: "workspace.created", resource: { type: "workspace", id: workspace.id }, data: { workspace, source: source.createdAs ?? "manual" } },
    { ...by, workspaceId: workspace.id, type: "workspace_member.created", resource: { type: "workspace_member", id: user.id }, data: { member, via: "owner" } },
  ]);
  const domain = emailDomain(user.email);
  const icon = domain && !isPersonalDomain(domain) ? await setWorkspaceIconFromDomain(env, workspace.id, domain) : null;
  if (icon) {
    const updated = (await getWorkspace(env, workspace.id)) ?? workspace;
    await emitSystemEvent(env, {
      ...by,
      workspaceId: workspace.id,
      type: "workspace_avatar.updated",
      resource: { type: "workspace", id: workspace.id },
      data: { workspace: updated, source: "favicon", contentType: icon.contentType, bytes: icon.bytes },
    });
    return updated;
  }
  return workspace;
}

export async function initialiseWorkspace(env: Env, workspace: Pick<Workspace, "id" | "createdAt">): Promise<void> {
  try {
    await getWorkspaceStub(env, workspace.id).init(workspace.id, workspace.createdAt);
    await markWorkspaceInitialised(env, workspace.id);
  } catch (error) {
    // The object initialises lazily too (its first call migrates it); a failed init only delays the
    // record of when it happened.
    logger.error("Could not initialise the workspace's Durable Object", { workspaceId: workspace.id }, error);
  }
}

// A new account's first workspace, named after the company ("Acme") or the person ("Jane's Workspace").
export async function createFirstWorkspaceForUser(env: Env, user: Person, source: EventSource = {}): Promise<Workspace> {
  const identity = workspaceIdentityFromUser({ email: user.email, name: user.name });
  return createWorkspaceForUser(env, user, identity, { ...source, createdAs: "signup" });
}

export async function joinWithInvite(env: Env, user: Person, invite: Invite, source: EventSource = {}): Promise<Workspace | null> {
  if (!isInviteOpen(invite) || invite.email !== user.email.toLowerCase()) return null;
  const workspace = await getWorkspace(env, invite.workspaceId);
  if (!workspace) return null;
  const member = await addMember(env, { workspaceId: workspace.id, userId: user.id, position: invite.position, invitedBy: invite.createdBy });
  await markInviteAccepted(env, { id: invite.id, userId: user.id });
  const by = sourced(user, source);
  await emitSystemEvents(env, [
    {
      ...by,
      workspaceId: workspace.id,
      type: "invite.accepted",
      resource: { type: "invite", id: invite.id },
      data: { invite: { ...invite, status: "accepted" }, userId: user.id },
    },
    { ...by, workspaceId: workspace.id, type: "workspace_member.created", resource: { type: "workspace_member", id: user.id }, data: { member, via: "invite" } },
  ]);
  return workspace;
}

export type LandingKind = "existing" | "joined" | "created" | "verify_email" | "none";
export interface Landing {
  kind: LandingKind;
  workspaceId?: string;
  workspaceSlug?: string;
}

// Where a signed-in person goes next, with the side effects to back it up:
// someone with workspaces lands in the one they used last; otherwise open invites are accepted, then a
// company domain whose workspace allows it is joined, and only then is a first workspace created. With
// `createFirst: false` none is, for a caller that creates and names it itself; their next sign-in without it does.
export async function resolveLanding(env: Env, user: Person, source: EventSource = {}, { createFirst = true }: { createFirst?: boolean } = {}): Promise<Landing> {
  const memberships = await listWorkspacesForUser(env, user.id);
  if (memberships.length) {
    const last = await lastWorkspaceId(env, user.id);
    const chosen = memberships.find((m) => m.workspace.id === last)?.workspace ?? memberships[0]?.workspace;
    return { kind: "existing", workspaceId: chosen?.id, workspaceSlug: chosen?.slug };
  }

  if (!user.emailVerified) return { kind: "verify_email" };

  try {
    for (const invite of await listInvitesByEmail(env, user.email)) {
      const joined = await joinWithInvite(env, user, invite, source);
      if (joined) return { kind: "joined", workspaceId: joined.id, workspaceSlug: joined.slug };
    }
  } catch (error) {
    logger.warn("Could not accept invites at landing", { userId: user.id }, error);
  }

  const domain = emailDomain(user.email);
  if (!isPersonalDomain(domain)) {
    try {
      const workspace = await getWorkspaceByDomain(env, domain);
      if (workspace?.autoJoinEnabledAt) {
        if (!(await getMember(env, { workspaceId: workspace.id, userId: user.id }))) {
          const member = await addMember(env, { workspaceId: workspace.id, userId: user.id, position: "member" });
          await emitSystemEvent(env, {
            ...sourced(user, source),
            workspaceId: workspace.id,
            type: "workspace_member.created",
            resource: { type: "workspace_member", id: user.id },
            data: { member, via: "domain" },
          });
        }
        return { kind: "joined", workspaceId: workspace.id, workspaceSlug: workspace.slug };
      }
    } catch (error) {
      logger.warn("Could not join the domain's workspace at landing", { userId: user.id, domain }, error);
    }
  }

  if (!createFirst) return { kind: "none" };
  const created = await createFirstWorkspaceForUser(env, user, source);
  return { kind: "created", workspaceId: created.id, workspaceSlug: created.slug };
}

async function lastWorkspaceId(env: Env, userId: string): Promise<string | null> {
  try {
    return await getUserStub(env, userId).lastWorkspaceId();
  } catch {
    return null;
  }
}

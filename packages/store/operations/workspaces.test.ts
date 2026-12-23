import { expect, test } from "bun:test";
import { getDefaultPermissionScopes } from "../schemas/permissions";
import { testStore } from "../test/d1";
import { createApiKey, deleteApiKey, listApiKeys, verifyApiKey, clearApiKeyCache } from "./api-keys";
import { createInvite, getInviteByToken, isInviteOpen, listInvites } from "./invites";
import { createTelemetryToken, revokeTelemetryToken, verifyTelemetryToken, clearTelemetryTokenCache } from "./telemetry-tokens";
import { createUser } from "./users";
import {
  addMember,
  availableSlug,
  clearWorkspaceCache,
  createWorkspace,
  getWorkspace,
  getWorkspaceBySlug,
  listMembers,
  listWorkspacesForUser,
  listWorkspacesToPurge,
  purgeWorkspaceRows,
  softDeleteWorkspace,
  WORKSPACE_PURGE_AFTER_MS,
} from "./workspaces";

async function setup() {
  clearWorkspaceCache();
  clearApiKeyCache();
  clearTelemetryTokenCache();
  const env = testStore();
  const ada = await createUser(env, { email: "ada@example.com", source: "email", emailVerified: true, name: "Ada" });
  const workspace = await createWorkspace(env, { name: "Analytical Engine", slug: "Analytical Engine", ownerId: ada.id });
  await addMember(env, { workspaceId: workspace.id, userId: ada.id, position: "owner" });
  return { env, ada, workspace };
}

test("a workspace gets a ws_ id, a slugified slug, and its creator as owner and last editor", async () => {
  const { env, ada, workspace } = await setup();
  expect(workspace.id).toMatch(/^ws_[0-9a-z]{32}$/);
  expect(workspace).toMatchObject({ slug: "analytical-engine", ownerId: ada.id, createdBy: ada.id, lastEditedBy: ada.id });
  expect((await getWorkspaceBySlug(env, "analytical-engine"))?.id).toBe(workspace.id);
  const members = await listMembers(env, workspace.id);
  expect(members.map((m) => [m.email, m.position])).toEqual([["ada@example.com", "owner"]]);
  expect(members[0]?.scopes).toEqual(getDefaultPermissionScopes("owner"));
});

test("a taken slug gets a suffix, reserved words are never slugs, and a deleted workspace keeps its slug", async () => {
  const { env, ada, workspace } = await setup();
  expect(await availableSlug(env, "analytical-engine")).toMatch(/^analytical-engine-[a-z0-9]{6}$/);
  expect(await availableSlug(env, "settings")).toMatch(/^settings-[a-z0-9]{6}$/);
  await softDeleteWorkspace(env, workspace.id, ada.id);
  expect(await getWorkspace(env, workspace.id)).toBeNull();
  expect((await getWorkspace(env, workspace.id, true))?.purgeAfter).toBeNumber();
  expect(await availableSlug(env, "analytical-engine")).not.toBe("analytical-engine");
  expect(await listWorkspacesForUser(env, ada.id)).toEqual([]);
});

test("members get their position's scopes; admins lack owner-only, members lack admin-only", () => {
  expect(getDefaultPermissionScopes("admin")).not.toContain("workspaces:delete");
  expect(getDefaultPermissionScopes("member")).not.toContain("workspace_members:write");
  expect(getDefaultPermissionScopes("member")).toContain("dashboards:write");
});

test("an invite token opens its invite once stored only as a hash, and re-inviting replaces the old one", async () => {
  const { env, ada, workspace } = await setup();
  const first = await createInvite(env, { workspaceId: workspace.id, email: "Bob@Example.com", position: "member", createdBy: ada.id });
  const second = await createInvite(env, { workspaceId: workspace.id, email: "bob@example.com", position: "admin", createdBy: ada.id });
  expect((await getInviteByToken(env, first.token))?.status).toBe("revoked");
  const open = await getInviteByToken(env, second.token);
  expect(open).toMatchObject({ email: "bob@example.com", position: "admin" });
  expect(open && isInviteOpen(open)).toBe(true);
  expect((await listInvites(env, workspace.id)).map((i) => i.id)).toEqual([second.invite.id]);
  expect(JSON.stringify(open)).not.toContain("tokenHash");
});

test("API keys and ingest tokens verify to their workspace and stop once deleted", async () => {
  const { env, ada, workspace } = await setup();
  const { apiKey, secret } = await createApiKey(env, { workspaceId: workspace.id, ownerId: ada.id, name: "ci", scopes: ["workspaces:read"] });
  expect((await verifyApiKey(env, secret))?.workspaceId).toBe(workspace.id);
  expect(await verifyApiKey(env, `${secret.slice(0, -1)}${secret.endsWith("0") ? "1" : "0"}`)).toBeNull();
  await deleteApiKey(env, { workspaceId: workspace.id, id: apiKey.id, deletedBy: ada.id });
  expect(await verifyApiKey(env, secret)).toBeNull();
  expect(await listApiKeys(env, { workspaceId: workspace.id })).toEqual([]);

  const ingest = await createTelemetryToken(env, { workspaceId: workspace.id, name: "prod", createdBy: ada.id });
  expect(ingest.secret).toStartWith("lli_");
  expect((await verifyTelemetryToken(env, ingest.secret))?.workspaceId).toBe(workspace.id);
  await revokeTelemetryToken(env, { workspaceId: workspace.id, id: ingest.token.id, revokedBy: ada.id });
  expect(await verifyTelemetryToken(env, ingest.secret)).toBeNull();
});

test("a deleted workspace's ingest tokens stop working, and purging it frees its slug", async () => {
  const { env, ada, workspace } = await setup();
  const { secret } = await createTelemetryToken(env, { workspaceId: workspace.id, name: "prod", createdBy: ada.id });
  expect(await verifyTelemetryToken(env, secret)).toMatchObject({ workspaceId: workspace.id });
  const deleted = await softDeleteWorkspace(env, workspace.id, ada.id);
  clearTelemetryTokenCache();
  expect(await verifyTelemetryToken(env, secret)).toBeNull();

  const due = (deleted.deletedAt as number) + WORKSPACE_PURGE_AFTER_MS;
  expect(await listWorkspacesToPurge(env, due - 1)).toEqual([]);
  expect((await listWorkspacesToPurge(env, due)).map((row) => row.id)).toEqual([workspace.id]);
  await purgeWorkspaceRows(env, workspace.id, due);
  expect(await listWorkspacesToPurge(env, due)).toEqual([]);
  expect(await listMembers(env, workspace.id)).toEqual([]);
  expect(await getWorkspace(env, workspace.id, true)).toMatchObject({ name: "", purgedAt: due });
  expect(await availableSlug(env, "analytical-engine")).toBe("analytical-engine");
});

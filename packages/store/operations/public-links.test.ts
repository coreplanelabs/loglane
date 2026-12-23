import { expect, test } from "bun:test";
import { testD1, testStore } from "../test/d1";
import { findPublicLink, registerPublicLink, unregisterResourceLinks, unregisterWorkspaceLinks } from "./public-links";
import { createUser } from "./users";
import { createWorkspace, softDeleteWorkspace } from "./workspaces";

async function setup() {
  const env = { ...testStore(), DO_INDEX: testD1("drizzle-index") };
  const ada = await createUser(env, { email: "ada@example.com", source: "email", emailVerified: true, name: "Ada" });
  const workspace = await createWorkspace(env, { name: "Acme", slug: "acme", ownerId: ada.id });
  return { env, ada, workspace };
}

test("a public token maps to its workspace and kind, and goes when its resource does", async () => {
  const { env, workspace } = await setup();
  await registerPublicLink(env, { token: "lls_abc", kind: "share", workspaceId: workspace.id, resourceId: "dsh_1" });
  expect(await findPublicLink(env, "lls_abc", "share")).toEqual({ workspaceId: workspace.id, resourceId: "dsh_1" });
  expect(await findPublicLink(env, "lls_abc", "snapshot")).toBeNull();
  expect(await findPublicLink(env, "lls_other", "share")).toBeNull();
  await unregisterResourceLinks(env, "dsh_1");
  expect(await findPublicLink(env, "lls_abc", "share")).toBeNull();
});

test("a deleted workspace's links stop working, and can be removed together", async () => {
  const { env, ada, workspace } = await setup();
  const other = await createWorkspace(env, { name: "Other", slug: "other", ownerId: ada.id });
  await registerPublicLink(env, { token: "lls_abc", kind: "share", workspaceId: workspace.id, resourceId: "dsh_1" });
  await registerPublicLink(env, { token: "lls_def", kind: "share", workspaceId: other.id, resourceId: "dsh_2" });
  await softDeleteWorkspace(env, workspace.id, ada.id);
  expect(await findPublicLink(env, "lls_abc", "share")).toBeNull();
  await unregisterWorkspaceLinks(env, workspace.id);
  expect(await env.DO_INDEX.prepare("SELECT resource_id FROM public_links").all()).toMatchObject({ results: [{ resource_id: "dsh_2" }] });
  expect(await findPublicLink(env, "lls_def", "share")).toEqual({ workspaceId: other.id, resourceId: "dsh_2" });
});

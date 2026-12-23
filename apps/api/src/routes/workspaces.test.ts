import { expect, test } from "bun:test";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { app } from "../app";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";

test("a member sees their workspaces, and another workspace answers 403 as if it did not exist", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  const list = (await (await ada.send("/api/v1/workspaces")).json()) as { workspaces: Array<{ id: string; position: string }> };
  expect(list.workspaces.map((w) => [w.id, w.position])).toEqual([[ada.workspace.id, "owner"]]);
  const other = await ada.send(`/api/v1/workspaces/${bob.workspace.id}`);
  expect(other.status).toBe(403);
  expect(((await other.json()) as { message: string }).message).toBe("Workspace not found");
});

test("creating a workspace makes you its owner and initialises its Durable Object; a taken slug gets a suffix", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const created = await ada.send("/api/v1/workspaces", "POST", { name: "Acme Corp", slug: "acme" });
  expect(created.status).toBe(201);
  const workspace = (await created.json()) as { id: string; slug: string; position: string; createdBy: string };
  expect(workspace).toMatchObject({ slug: "acme", position: "owner", createdBy: ada.user.id });
  expect((await getWorkspaceStub(env, workspace.id).getIdentity()).id).toBe(workspace.id);
  const again = (await (await ada.send("/api/v1/workspaces", "POST", { name: "Acme Two", slug: "acme" })).json()) as { slug: string };
  expect(again.slug).toMatch(/^acme-[a-z0-9]{6}$/);
  expect((await ada.send("/api/v1/workspaces", "POST", { name: "Settings", slug: "settings" })).status).toBe(400);
});

test("creating a workspace returns an API key that works in it at once, unless asked not to", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const created = (await (await ada.send("/api/v1/workspaces", "POST", { name: "Acme Corp" })).json()) as { id: string; apiKey: string; apiKeyId: string };
  expect(created.apiKey).toMatch(/^llk_/);
  const withKey = (path: string, method = "GET", body?: unknown) =>
    app.request(
      `https://logs.example.com${path}`,
      { method, headers: { authorization: `Bearer ${created.apiKey}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
      env,
      testCtx,
    );
  expect((await withKey(`/api/v1/settings/${created.id}`)).status).toBe(200);
  const token = (await (await withKey(`/api/v1/telemetry-tokens/${created.id}`, "POST", { name: "shop" })).json()) as { secret: string };
  expect(token.secret).toMatch(/^lli_/);
  expect((await withKey(`/api/v1/workspaces/${ada.workspace.id}`)).status).toBe(403);
  const [event] = await sentEvents(env, "api_key.created");
  expect(event).toMatchObject({ workspaceId: created.id, resource: { id: created.apiKeyId } });
  expect(JSON.stringify(await sentEvents(env))).not.toContain(created.apiKey);

  const without = (await (await ada.send("/api/v1/workspaces", "POST", { name: "No key", createApiKey: false })).json()) as { id: string; apiKey?: string };
  expect(without.id).toBeString();
  expect(without.apiKey).toBeUndefined();
});

test("members cannot rename the workspace or invite; the owner can, and an invite joins on accept", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const bob = await testMember(env, app, { email: "bob@example.com", workspace: ada.workspace, position: "member" });
  expect((await bob.send(`/api/v1/workspaces/${ada.workspace.id}`, "PATCH", { name: "Bob's now" })).status).toBe(403);
  expect((await bob.send(`/api/v1/invites/${ada.workspace.id}`, "POST", { email: "cy@example.com" })).status).toBe(403);

  const renamed = (await (await ada.send(`/api/v1/workspaces/${ada.workspace.id}`, "PATCH", { name: "Analytical Engine" })).json()) as { name: string; lastEditedBy: string };
  expect(renamed).toMatchObject({ name: "Analytical Engine", lastEditedBy: ada.user.id });

  const invited = (await (await ada.send(`/api/v1/invites/${ada.workspace.id}`, "POST", { email: "cy@example.com" })).json()) as { url: string };
  const token = new URL(invited.url).searchParams.get("invite") ?? "";
  const cy = await testMember(env, app, { email: "cy@example.com", name: "Cy" });
  const accepted = await cy.send("/api/v1/invites/accept", "POST", { token });
  expect(accepted.status).toBe(200);
  const members = (await (await ada.send(`/api/v1/members/${ada.workspace.id}`)).json()) as { members: Array<{ email: string; position: string }> };
  expect(members.members.map((m) => `${m.email}:${m.position}`).sort()).toEqual(["ada@example.com:owner", "bob@example.com:member", "cy@example.com:member"]);
});

test("an API key reaches only its workspace, only within its scopes, and cannot manage keys", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const other = (await (await ada.send("/api/v1/workspaces", "POST", { name: "Second one" })).json()) as { id: string };
  const created = (await (await ada.send(`/api/v1/api-keys/${ada.workspace.id}`, "POST", { name: "ci", scopes: ["workspaces:read"] })).json()) as { secret: string };
  const withKey = (path: string, method = "GET") =>
    app.request(`https://logs.example.com${path}`, { method, headers: { authorization: `Bearer ${created.secret}` } }, env, { waitUntil: () => {} } as unknown as ExecutionContext);
  expect((await withKey(`/api/v1/workspaces/${ada.workspace.id}`)).status).toBe(200);
  expect((await withKey(`/api/v1/workspaces/${other.id}`)).status).toBe(403);
  expect((await withKey(`/api/v1/members/${ada.workspace.id}`)).status).toBe(403);
  expect((await withKey(`/api/v1/api-keys/${ada.workspace.id}`)).status).toBe(403);
  const beyond = await ada.send(`/api/v1/api-keys/${ada.workspace.id}`, "POST", { name: "too much", scopes: ["nope:read"] });
  expect(beyond.status).toBe(400);
});

test("only the owner deletes a workspace, and its object is marked deleted", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const bob = await testMember(env, app, { email: "bob@example.com", workspace: ada.workspace, position: "admin" });
  expect((await bob.send(`/api/v1/workspaces/${ada.workspace.id}`, "DELETE")).status).toBe(403);
  expect((await ada.send(`/api/v1/workspaces/${ada.workspace.id}`, "DELETE")).status).toBe(200);
  expect((await getWorkspaceStub(env, ada.workspace.id).getIdentity()).deletedAt).toBeNumber();
  expect((await ada.send(`/api/v1/workspaces/${ada.workspace.id}`)).status).toBe(403);
});

test("an admin uploads and removes the icon; members can read it but not change it", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const bob = await testMember(env, app, { email: "bob@example.com", workspace: ada.workspace, position: "member" });
  const path = `/api/v1/workspaces/${ada.workspace.id}/icon`;
  expect((await ada.send(path)).status).toBe(404);
  const put = (who: typeof ada, type: string, bytes: Uint8Array) =>
    app.request(
      `https://logs.example.com${path}`,
      { method: "PUT", headers: { cookie: who.cookie, origin: "https://logs.example.com", "content-type": type }, body: bytes },
      env,
      testCtx,
    );
  expect((await put(bob, "image/png", new Uint8Array([1, 2, 3]))).status).toBe(403);
  expect((await put(ada, "text/html", new Uint8Array([1]))).status).toBe(400);
  const uploaded = await put(ada, "image/png", new Uint8Array([137, 80, 78, 71]));
  expect(uploaded.status).toBe(200);
  expect(((await uploaded.json()) as { iconUpdatedAt: number | null }).iconUpdatedAt).toBeNumber();
  const read = await bob.send(path);
  expect(read.headers.get("content-type")).toBe("image/png");
  expect(new Uint8Array(await read.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
  const removed = (await (await ada.send(path, "DELETE")).json()) as { iconUpdatedAt: number | null };
  expect(removed.iconUpdatedAt).toBeNull();
  expect((await ada.send(path)).status).toBe(404);
});

test("every workspace action is an internal event in its workspace, attributed to who did it, with no secret in it", async () => {
  const env = testEnv();
  const ada = await testMember(env, app, { email: "ada@acme.io" });
  const ws = ada.workspace.id;
  const bob = await testMember(env, app, { email: "bob@example.com", workspace: ada.workspace, position: "member" });

  await ada.send(`/api/v1/workspaces/${ws}`, "PATCH", { name: "Analytical Engine", domain: "acme.io" });
  await ada.send(`/api/v1/workspaces/${ws}/visit`, "POST");
  await ada.send(`/api/v1/members/${ws}/${bob.user.id}`, "PATCH", { position: "admin" });
  const invited = (await (await ada.send(`/api/v1/invites/${ws}`, "POST", { email: "cy@example.com" })).json()) as { invite: { id: string }; url: string };
  const inviteToken = new URL(invited.url).searchParams.get("invite") ?? "";
  await app.request(`https://logs.example.com/api/auth/invites/${encodeURIComponent(inviteToken)}`, {}, env, testCtx);
  const cy = await testMember(env, app, { email: "cy@example.com", name: "Cy" });
  await cy.send("/api/v1/invites/accept", "POST", { token: inviteToken });
  await cy.send(`/api/v1/members/${ws}/${cy.user.id}`, "DELETE");
  await ada.send(`/api/v1/members/${ws}/${bob.user.id}`, "DELETE");
  const second = (await (await ada.send(`/api/v1/invites/${ws}`, "POST", { email: "dee@example.com" })).json()) as { invite: { id: string }; url: string };
  await ada.send(`/api/v1/invites/${ws}/${second.invite.id}`, "DELETE");
  const key = (await (await ada.send(`/api/v1/api-keys/${ws}`, "POST", { name: "ci", scopes: ["workspaces:read"] })).json()) as { apiKey: { id: string }; secret: string };
  await ada.send(`/api/v1/api-keys/${ws}/${key.apiKey.id}`, "PATCH", { name: "ci-2" });
  await ada.send(`/api/v1/api-keys/${ws}/${key.apiKey.id}`, "DELETE");
  const token = (await (await ada.send(`/api/v1/telemetry-tokens/${ws}`, "POST", { name: "prod" })).json()) as { token: { id: string }; secret: string };
  await ada.send(`/api/v1/telemetry-tokens/${ws}/${token.token.id}`, "PATCH", { name: "production" });
  await ada.send(`/api/v1/telemetry-tokens/${ws}/${token.token.id}`, "DELETE");

  const events = (await sentEvents(env)).filter((event) => event.workspaceId === ws);
  const types: string[] = events.map((event) => event.type);
  for (const type of [
    "workspace.updated",
    "workspace_domain.claimed",
    "workspace.visited",
    "workspace_member.updated",
    "invite.created",
    "invite.link_resolved",
    "invite.accepted",
    "workspace_member.created",
    "workspace_member.deleted",
    "invite.deleted",
    "api_key.created",
    "api_key.updated",
    "api_key.deleted",
    "telemetry_token.created",
    "telemetry_token.updated",
    "telemetry_token.deleted",
  ]) {
    expect(types).toContain(type);
  }
  const updated = events.find((event) => event.type === "workspace.updated");
  expect(updated).toMatchObject({ origin: "web", actor: { type: "user", id: ada.user.id }, resource: { type: "workspace", id: ws } });
  expect(updated?.data.changes).toEqual(expect.arrayContaining(["domain", "name"]));
  expect(events.find((event) => event.type === "workspace_member.updated")?.data).toMatchObject({ previousPosition: "member", member: { position: "admin" } });
  expect(events.filter((event) => event.type === "workspace_member.deleted").map((event) => event.data.reason)).toEqual(["left", "removed"]);
  expect(events.find((event) => event.type === "invite.link_resolved")).toMatchObject({ origin: "public", actor: { type: "anonymous" } });
  expect(events.find((event) => event.type === "invite.accepted")).toMatchObject({ actor: { type: "user", id: cy.user.id } });
  expect(events.find((event) => event.type === "telemetry_token.updated")?.data).toMatchObject({ token: { name: "production" } });

  const serialized = JSON.stringify(events);
  for (const secret of [key.secret, token.secret, inviteToken, invited.url]) expect(serialized).not.toContain(secret);
});

test("creating and deleting a workspace, and uploading and removing its icon, are internal events", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const created = (await (await ada.send("/api/v1/workspaces", "POST", { name: "Second one" })).json()) as { id: string };
  await app.request(
    `https://logs.example.com/api/v1/workspaces/${created.id}/icon`,
    { method: "PUT", headers: { cookie: ada.cookie, "content-type": "image/png", origin: "https://logs.example.com" }, body: new Uint8Array([137, 80, 78, 71]) },
    env,
    testCtx,
  );
  await ada.send(`/api/v1/workspaces/${created.id}/icon`, "DELETE");
  await ada.send(`/api/v1/workspaces/${created.id}`, "DELETE");
  const events = (await sentEvents(env)).filter((event) => event.workspaceId === created.id);
  expect(events.map((event) => event.type)).toEqual([
    "workspace.created",
    "workspace_member.created",
    "api_key.created",
    "workspace_avatar.updated",
    "workspace_avatar.deleted",
    "workspace.deleted",
  ]);
  expect(events[0]?.data).toMatchObject({ source: "manual", workspace: { name: "Second one" } });
  expect(events[1]?.data).toMatchObject({ via: "owner" });
  expect(events[3]?.data).toMatchObject({ source: "upload", contentType: "image/png", bytes: 4 });
});

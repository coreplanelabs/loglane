import { expect, test } from "bun:test";
import { PermissionScopes } from "@loglane/store/permissions";
import { app } from "../app";
import { sentEvents, testCtx, testEnv, testMember } from "../test-env";

async function signedIn() {
  const env = testEnv();
  const ada = await testMember(env, app);
  const ws = ada.workspace.id;
  const kv = async (slug: string) => {
    const value = await env.KV.get(`dataset:${ws}:${slug}`);
    return value === null ? null : JSON.parse(value);
  };
  return { env, ada, ws, send: ada.send, kv };
}

const dropHealth = { name: "Health checks", when: [{ field: "attribute", key: "path", operation: "is", value: "/health" }], action: "drop" };

test("a dataset's rules are saved, versioned and published to KV under the workspace for ingest", async () => {
  const { send, ws, kv, ada } = await signedIn();
  const created = await send(`/api/v1/datasets/${ws}`, "POST", { slug: "Web", scrub: true, rules: [dropHealth] });
  expect(created.status).toBe(201);
  const dataset = (await created.json()) as { slug: string; version: number; rules: Array<{ id: string }>; createdBy: string };
  expect(dataset.slug).toBe("web");
  expect(dataset.createdBy).toBe(ada.user.id);
  expect(dataset.rules[0]?.id).toMatch(/^rule_/);
  expect((await kv("web")).config).toMatchObject({ slug: "web", version: 1, rules: [{ action: "drop" }] });

  const updated = await send(`/api/v1/datasets/${ws}/web`, "PATCH", { version: 1, scrub: false });
  expect(updated.status).toBe(200);
  expect(((await updated.json()) as { lastEditedBy: string }).lastEditedBy).toBe(ada.user.id);
  expect((await kv("web")).config).toMatchObject({ scrub: false, version: 2 });
  expect((await send(`/api/v1/datasets/${ws}/web`, "PATCH", { version: 1, enabled: false })).status).toBe(409);
  const disabled = (await (await send(`/api/v1/datasets/${ws}/web`, "PATCH", { version: 2, enabled: false })).json()) as { enabled: boolean; disabledAt: number | null };
  expect(disabled).toMatchObject({ enabled: false, disabledAt: expect.any(Number) });
  // Ingest still reads a plain enabled flag from KV.
  expect((await kv("web")).config).toMatchObject({ enabled: false, version: 3 });

  const list = (await (await send(`/api/v1/datasets/${ws}`)).json()) as { datasets: unknown[]; autoCreateLimit: number };
  expect(list.datasets).toHaveLength(1);

  expect((await send(`/api/v1/datasets/${ws}/web`, "DELETE")).status).toBe(200);
  expect(await kv("web")).toBeNull();
  expect((await send(`/api/v1/datasets/${ws}/web`)).status).toBe(404);
});

test("creating, changing and deleting a dataset are internal events, with what changed", async () => {
  const { env, send, ws, ada } = await signedIn();
  const dataset = (await (await send(`/api/v1/datasets/${ws}`, "POST", { slug: "web", rules: [dropHealth] })).json()) as { id: string };
  await send(`/api/v1/datasets/${ws}/web`, "PATCH", { version: 1, scrub: false });
  await send(`/api/v1/datasets/${ws}/web`, "DELETE");
  const events = await sentEvents(env, "dataset.created", "dataset.updated", "dataset.deleted");
  expect(events.map((event) => event.type)).toEqual(["dataset.created", "dataset.updated", "dataset.deleted"]);
  for (const event of events)
    expect(event).toMatchObject({ workspaceId: ws, origin: "web", actor: { type: "user", id: ada.user.id }, resource: { type: "dataset", id: dataset.id } });
  expect(events[0]?.data).toMatchObject({ automatic: false, dataset: { slug: "web" } });
  expect(events[1]?.data.changes).toEqual(["scrub"]);
});

test("two workspaces each have their own dataset of the same name, and cannot reach the other's", async () => {
  const { env, send, ws, kv } = await signedIn();
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  await send(`/api/v1/datasets/${ws}`, "POST", { slug: "web", scrub: false });
  expect((await bob.send(`/api/v1/datasets/${bob.workspace.id}`, "POST", { slug: "web" })).status).toBe(201);
  expect((await kv("web")).config).toMatchObject({ scrub: false });
  const denied = await bob.send(`/api/v1/datasets/${ws}/web`);
  expect(denied.status).toBe(403);
  expect(((await denied.json()) as { message: string }).message).toBe("Workspace not found");
});

test("deleting a dataset needs datasets:delete, which members do not hold", async () => {
  const { env, ada, ws, send } = await signedIn();
  const bob = await testMember(env, app, { email: "bob@example.com", workspace: ada.workspace, position: "member" });
  await send(`/api/v1/datasets/${ws}`, "POST", { slug: "web" });
  expect((await bob.send(`/api/v1/datasets/${ws}/web`, "PATCH", { version: 1, scrub: false })).status).toBe(200);
  expect((await bob.send(`/api/v1/datasets/${ws}/web`, "DELETE")).status).toBe(403);
});

test("rules are checked before saving, and can be tried on a sample event", async () => {
  const { send, ws } = await signedIn();
  const bad = await send(`/api/v1/datasets/${ws}`, "POST", { slug: "web", rules: [{ action: "extract", pattern: "(" }] });
  expect(bad.status).toBe(400);
  expect(((await bad.json()) as { data: { code: string } }).data.code).toBe("invalid_rules");

  await send(`/api/v1/datasets/${ws}`, "POST", { slug: "web", rules: [dropHealth] });
  const dropped = (await (await send(`/api/v1/datasets/${ws}/web/test`, "POST", { event: { message: "ok", path: "/health" } })).json()) as { kept: boolean };
  expect(dropped.kept).toBe(false);

  const settings = { enabled: true, scrub: true, scrubDetectors: ["email"], rules: [{ action: "mask", keys: ["user.*"] }] };
  const preview = (await (
    await send(`/api/v1/datasets/${ws}/web/test`, "POST", { event: { message: "hi a@b.co", user: { name: "ada" }, password: "hunter2" }, settings })
  ).json()) as {
    kept: boolean;
    stored: { message: string; attributes: Record<string, string> };
  };
  expect(preview.kept).toBe(true);
  expect(preview.stored.message).toBe("hi [REDACTED:email]");
  expect(preview.stored.attributes["user.name"]).toBe("***");
  expect(preview.stored.attributes.password).toBe("*******");
});

test("API keys can read and change datasets within their scopes", async () => {
  const { env, send, ws } = await signedIn();
  const key = async (scopes?: string[]) => ((await (await send(`/api/v1/api-keys/${ws}`, "POST", { name: "agent", scopes })).json()) as { secret: string }).secret;
  const asKey = (secret: string, method: string, body?: unknown) =>
    app.request(
      `https://logs.example.com/api/v1/datasets/${ws}`,
      { method, headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined },
      env,
      testCtx,
    );
  await send(`/api/v1/datasets/${ws}`, "POST", { slug: "web" });
  const full = await key();
  expect((await asKey(full, "GET")).status).toBe(200);
  expect((await asKey(full, "POST", { slug: "other" })).status).toBe(201);
  const readOnly = await key([PermissionScopes.DATASETS_READ]);
  expect((await asKey(readOnly, "GET")).status).toBe(200);
  expect((await asKey(readOnly, "POST", { slug: "third" })).status).toBe(403);
});

test("a deleted dataset's slug can be created again", async () => {
  const { send, ws, kv } = await signedIn();
  expect((await send(`/api/v1/datasets/${ws}`, "POST", { slug: "web", scrub: false })).status).toBe(201);
  expect((await send(`/api/v1/datasets/${ws}/web`, "DELETE")).status).toBe(200);
  expect((await send(`/api/v1/datasets/${ws}/web`, "DELETE")).status).toBe(404);
  expect(((await (await send(`/api/v1/datasets/${ws}`)).json()) as { datasets: unknown[] }).datasets).toEqual([]);
  const again = await send(`/api/v1/datasets/${ws}`, "POST", { slug: "web" });
  expect(again.status).toBe(201);
  expect((await again.json()) as object).toMatchObject({ slug: "web", scrub: true, version: 1 });
  expect((await kv("web")).config).toMatchObject({ scrub: true, version: 1 });
});

test("the audit trail is not listed with the datasets, but can still be read by name", async () => {
  const { send, ws } = await signedIn();
  expect((await send(`/api/v1/datasets/${ws}`, "POST", { slug: "loglane-audit" })).status).toBe(201);
  expect((await send(`/api/v1/datasets/${ws}`, "POST", { slug: "web" })).status).toBe(201);
  const list = (await (await send(`/api/v1/datasets/${ws}`)).json()) as { datasets: Array<{ slug: string }> };
  expect(list.datasets.map((dataset) => dataset.slug)).toEqual(["web"]);
  expect((await send(`/api/v1/datasets/${ws}/loglane-audit`)).status).toBe(200);
});

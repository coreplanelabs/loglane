import { afterEach, expect, test } from "bun:test";
import { createUser } from "@loglane/store/users";
import { listMembers } from "@loglane/store/workspaces";
import { sentEvents, testEnv } from "../test-env";
import { readWorkspaceIcon } from "../workspace-icon";
import { resolveLanding } from "./workspaces";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// The site a favicon request asks about, or null for any other request.
function faviconSite(url: string): string | null {
  const { pathname, searchParams } = new URL(url);
  return pathname === "/faviconV2" ? searchParams.get("url") : null;
}

// Stands in for Google's favicon service: acme.com has one, nothing else does.
function fakeFavicons() {
  const asked: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    if (faviconSite(url) === "https://acme.com") {
      return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } });
    }
    return new Response("", { status: 404 });
  }) as typeof fetch;
  return asked;
}

test("a work address gets a workspace named after the company, with the company's favicon as its icon", async () => {
  const asked = fakeFavicons();
  const env = testEnv();
  const user = await createUser(env, { email: "jane.doe@acme.com", source: "email", emailVerified: true, name: "Jane Doe" });
  const landing = await resolveLanding(env, user);
  expect(landing).toMatchObject({ kind: "created", workspaceSlug: "acme" });
  // Without fallback_opts=SIZE the service answers 404 for any site with no 128 px icon, which is most.
  expect(asked.some((url) => faviconSite(url) === "https://acme.com" && url.includes("fallback_opts=SIZE"))).toBe(true);
  const icon = await readWorkspaceIcon(env, landing.workspaceId as string);
  expect(icon?.contentType).toBe("image/png");
  expect(new Uint8Array(icon?.body ?? new ArrayBuffer(0))[0]).toBe(137);
  const [owner] = await listMembers(env, landing.workspaceId as string);
  expect(owner).toMatchObject({ email: "jane.doe@acme.com", position: "owner" });

  const events = await sentEvents(env);
  expect(events.map((event) => event.type)).toEqual(["workspace.created", "workspace_member.created", "workspace_avatar.updated"]);
  for (const event of events) expect(event).toMatchObject({ workspaceId: landing.workspaceId, origin: "web", actor: { type: "user", id: user.id, email: user.email } });
  expect(events[0]?.data).toMatchObject({ source: "signup", workspace: { name: "Acme" } });
  expect(events[2]?.data).toMatchObject({ source: "favicon", contentType: "image/png", bytes: 4 });
});

test("joining a company's workspace by its domain is a member event", async () => {
  fakeFavicons();
  const env = testEnv();
  const jane = await createUser(env, { email: "jane@acme.com", source: "email", emailVerified: true, name: "Jane" });
  const first = await resolveLanding(env, jane);
  const { updateWorkspace } = await import("@loglane/store/workspaces");
  await updateWorkspace(env, first.workspaceId as string, { domain: "acme.com", autoJoinEnabled: true, editedBy: jane.id });
  const joe = await createUser(env, { email: "joe@acme.com", source: "email", emailVerified: true, name: "Joe" });
  const joined = await resolveLanding(env, joe, { origin: "oauth" });
  expect(joined).toMatchObject({ kind: "joined", workspaceId: first.workspaceId });
  const [event] = (await sentEvents(env, "workspace_member.created")).filter((e) => e.resource.id === joe.id);
  expect(event).toMatchObject({ origin: "oauth", workspaceId: first.workspaceId, actor: { type: "user", id: joe.id }, data: { via: "domain", member: { position: "member" } } });
});

test("a personal address gets the person's workspace and no favicon lookup", async () => {
  const asked = fakeFavicons();
  const env = testEnv();
  const user = await createUser(env, { email: "jane.doe@gmail.com", source: "email", emailVerified: true, name: "Jane Doe" });
  const landing = await resolveLanding(env, user);
  expect(landing).toMatchObject({ kind: "created", workspaceSlug: "janes-workspace" });
  expect(asked.filter((url) => url.includes("faviconV2"))).toEqual([]);
  expect(await readWorkspaceIcon(env, landing.workspaceId as string)).toBeNull();
});

test("a company without a favicon keeps the initial", async () => {
  fakeFavicons();
  const env = testEnv();
  const user = await createUser(env, { email: "sam@globex.io", source: "email", emailVerified: true, name: "Sam" });
  const landing = await resolveLanding(env, user);
  expect(landing.workspaceSlug).toBe("globex");
  expect(await readWorkspaceIcon(env, landing.workspaceId as string)).toBeNull();
});

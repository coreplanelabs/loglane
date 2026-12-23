import { expect, test } from "bun:test";
import { app } from "../app";
import { sentEvents, testEnv, testMember } from "../test-env";

test("the app's page views join the workspace's events, without query strings", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const ws = ada.workspace.id;
  const response = await ada.send(`/api/v1/events/${ws}`, "POST", {
    events: [{ type: "page.viewed", path: "/acme/dashboards/dsh_1?token=secret", route: "/:workspace/dashboards/:id", title: "Overview" }],
  });
  expect(response.status).toBe(202);
  const [event] = await sentEvents(env, "page.viewed");
  expect(event).toMatchObject({
    workspaceId: ws,
    origin: "web",
    actor: { type: "user", id: ada.user.id },
    resource: { type: "page", id: "/:workspace/dashboards/:id" },
    data: { path: "/acme/dashboards/dsh_1", route: "/:workspace/dashboards/:id" },
  });
  expect(JSON.stringify(event)).not.toContain("secret");
});

test("the CLI's commands keep flag names and drop their values", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const response = await ada.send("/api/v1/events", "POST", {
    events: [{ type: "cli.command_received", command: "query", flags: ["--dataset=prod", "--json"], version: "0.1.0", ok: true, durationMs: 12 }],
  });
  expect(response.status).toBe(202);
  const [event] = await sentEvents(env, "cli.command_received");
  expect(event).toMatchObject({ workspaceId: "", resource: { type: "cli_command", id: "query" }, data: { flags: ["--dataset", "--json"], ok: true } });
});

test("only page views and CLI commands can be reported, and only in a workspace the caller belongs to", async () => {
  const env = testEnv();
  const ada = await testMember(env, app);
  const bob = await testMember(env, app, { email: "bob@example.com", name: "Bob" });
  expect((await ada.send(`/api/v1/events/${ada.workspace.id}`, "POST", { events: [{ type: "workspace.deleted" }] })).status).toBe(400);
  expect((await bob.send(`/api/v1/events/${ada.workspace.id}`, "POST", { events: [{ type: "page.viewed", path: "/" }] })).status).toBe(403);
  expect(await sentEvents(env, "page.viewed")).toHaveLength(0);
});

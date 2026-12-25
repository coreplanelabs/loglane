import { describe, expect, test } from "bun:test";
import { compileFunction } from "node:vm";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { type ApiKey, createApiKey } from "@loglane/store/api-keys";
import { ALL_PERMISSIONS, getReadPermissionScopes, type PermissionString } from "@loglane/store/permissions";
import released from "../../../packages/cli/package.json";
import { app } from "./app";
import type { Bindings } from "./bindings";
import { budgeted, type CodeExecutor, handleMcp, handleMcpMessage, MCP_SESSION_HEADER, type McpContext, mcpCallerOf } from "./mcp";
import { type OpenApiDocument, requestForTool, resolveDocument, resolveRefs, routeTools, toolNameOf } from "./mcp-routes";
import { testCtx as ctx, sentEvents, testEnv, testMember } from "./test-env";

const ORIGIN = "https://logs.example.com";

type Session = { env: Bindings; headers: Record<string, string>; ws: string; slug: string; query: string };

// A signed-in person whose MCP URL names their workspace (`?workspace=`), unless `query` says otherwise.
async function signedIn(): Promise<Session> {
  const env = testEnv();
  const ada = await testMember(env, app);
  return { env, headers: { cookie: ada.cookie, origin: ORIGIN }, ws: ada.workspace.id, slug: ada.workspace.slug, query: `?workspace=${ada.workspace.id}` };
}

// The same workspace through an API key with these scopes, which is how agents connect.
async function withKey(session: Session, scopes: PermissionString[]): Promise<Session> {
  const ada = await testMember(session.env, app);
  const { secret } = await createApiKey(session.env, { workspaceId: session.ws, ownerId: ada.user.id, name: "agent", scopes });
  return { ...session, headers: { authorization: `Bearer ${secret}` }, query: "" };
}

let rpcId = 0;
async function mcpResponse(session: Session, method: string, params?: Record<string, unknown>, headers: Record<string, string> = {}) {
  return app.request(
    `${ORIGIN}/mcp${session.query}`,
    { method: "POST", headers: { ...session.headers, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) },
    session.env,
    ctx,
  );
}
async function mcp(session: Session, method: string, params?: Record<string, unknown>, headers: Record<string, string> = {}) {
  return (await (await mcpResponse(session, method, params, headers)).json()) as { result: Record<string, unknown>; error?: { code: number; message: string } };
}
async function tool(session: Session, name: string, args: Record<string, unknown>, headers: Record<string, string> = {}) {
  const { result } = await mcp(session, "tools/call", { name, arguments: args }, headers);
  const text = (result.content as Array<{ text: string }>)[0]?.text ?? "";
  let value: unknown = text;
  try {
    value = JSON.parse(text);
  } catch {}
  return { isError: result.isError as boolean, text, value: value as Record<string, unknown> };
}

// Runs the code in this process with the providers in scope, the way the Dynamic Worker does in production.
const localExecutor: CodeExecutor = {
  async execute(code, providers) {
    const names = providers.map((p) => p.name);
    try {
      const fn = compileFunction(`return (${code})();`, names) as (...args: unknown[]) => Promise<unknown>;
      return { result: await fn(...providers.map((p) => p.fns)) };
    } catch (error) {
      return { result: undefined, error: error instanceof Error ? error.message : String(error) };
    }
  },
};

const OPENAPI = { openapi: "3.0.0", info: { title: "Loglane API", version: "0.1.0" } };
const resolvedSpec = () => resolveDocument(app.getOpenAPIDocument(OPENAPI) as unknown as OpenApiDocument);

function codeContext(session: Session, allowWrites = false): McpContext {
  return {
    allowWrites,
    workspace: async () => ({ id: session.ws, slug: session.slug, name: "Ada Workspace" }),
    executor: localExecutor,
    spec: async () => resolvedSpec(),
    call: async ({ method, path, query, body }) => {
      const url = new URL(path, ORIGIN);
      for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v));
      const headers = { ...session.headers, "content-type": "application/json" };
      const res = await app.request(url.toString(), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }, session.env, ctx);
      return { status: res.status, body: await res.json() };
    },
  };
}
async function code(context: McpContext, name: string, source: string) {
  const answer = (await handleMcpMessage(context, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { code: source } } })) as {
    result: { content: Array<{ text: string }>; isError: boolean };
  };
  const text = answer.result.content[0]?.text ?? "";
  let value: unknown = text;
  try {
    value = JSON.parse(text);
  } catch {}
  return { isError: answer.result.isError, text, value };
}

describe("the REST API as tools", () => {
  test("initialize carries the instructions and tools/list the five tools", async () => {
    const session = await signedIn();
    const init = await mcp(session, "initialize", { protocolVersion: "2025-03-26" });
    expect(init.result.protocolVersion).toBe("2025-03-26");
    expect(init.result.serverInfo).toEqual({ name: "loglane", version: released.version });
    expect(String(init.result.instructions)).toContain("searchTools");
    expect(String(init.result.instructions)).toContain(session.ws);
    const list = await mcp(session, "tools/list");
    expect((list.result.tools as Array<{ name: string }>).map((t) => t.name)).toEqual(["search", "execute", "searchTools", "runTool", "runCode"]);
  });

  test("every operation of the document is a tool, except the CLI's device login", () => {
    const tools = routeTools(resolvedSpec());
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["telemetryQuery", "dashboardsList", "dashboardsSharesCreate", "alertsRulesCreate", "issuesUpdate", "markersCreate"]));
    expect(names.some((n) => n.startsWith("cliSessions"))).toBe(false);
    expect(new Set(names).size).toBe(names.length);
    const query = tools.find((t) => t.name === "telemetryQuery");
    expect(query).toMatchObject({ method: "POST", path: "/api/v1/telemetry/{workspaceId}/query", readOnly: true, tag: "Telemetry" });
    // workspaceId is optional for agents: the session's workspace fills it in.
    expect(((query?.inputSchema ?? {}) as { required?: string[] }).required ?? []).not.toContain("workspaceId");
    expect(JSON.stringify(query?.inputSchema)).not.toContain("$ref");
    expect(tools.find((t) => t.name === "dashboardsSharesList")?.tag).toBe("Dashboards");
    expect(tools.find((t) => t.name === "markersDelete")?.readOnly).toBe(false);
  });

  test("searchTools finds tools by keyword and runTool runs them", async () => {
    const session = await signedIn();
    const found = await tool(session, "searchTools", { query: "dashboard", limit: 3 });
    const entries = found.value.tools as Array<{ name: string; inputSchema: unknown }>;
    expect(entries).toHaveLength(3);
    expect(entries.every((t) => t.name.toLowerCase().includes("dashboard"))).toBe(true);
    expect(found.value.writesAllowed).toBe(true);

    expect((await tool(session, "runTool", { toolName: "dashboardsList" })).value).toMatchObject({ dashboards: [] });
  });

  const createMarker = { toolName: "markersCreate", params: { body: { name: "Deploy api", type: "deployment" } } };

  test("a key with the write scope writes, with no header", async () => {
    const agent = await withKey(await signedIn(), ["markers:read", "markers:write"]);
    expect((await tool(agent, "searchTools", { limit: 1 })).value.writesAllowed).toBe(true);
    const created = await tool(agent, "runTool", createMarker);
    expect(created.isError).toBe(false);
    expect(created.value).toMatchObject({ marker: { name: "Deploy api" } });
  });

  test("a write scope opens only its own writes, and the refusal names the missing one", async () => {
    const agent = await withKey(await signedIn(), ["markers:read", "markers:write"]);
    const created = await tool(agent, "runTool", createMarker);
    const { id } = created.value.marker as { id: string };
    const deleted = await tool(agent, "runTool", { toolName: "markersDelete", params: { id } });
    expect(deleted.value).toMatchObject({ error: { status: 403, message: expect.stringContaining("markers:delete") } });
    const dashboard = await tool(agent, "runTool", { toolName: "dashboardsCreate", params: { body: { name: "Overview" } } });
    expect(dashboard.value).toMatchObject({ error: { status: 403, message: expect.stringContaining("dashboards:write") } });
    expect((await tool(agent, "runTool", { toolName: "markersList" })).value).toMatchObject({ markers: [{ id }] });
  });

  test("a read-only key changes nothing, whatever the old opt-in header says", async () => {
    const session = await signedIn();
    const agent = await withKey(session, getReadPermissionScopes());
    expect((await tool(agent, "searchTools", { limit: 1 })).value.writesAllowed).toBe(false);
    for (const headers of [{}, { "x-loglane-allow-writes": "true" }] as Array<Record<string, string>>) {
      const refused = await tool(agent, "runTool", createMarker, headers);
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain("read-only");
    }
    // Leaving a workspace needs only a read scope in the API, so the session itself has to refuse it.
    const leave = await tool(agent, "runTool", { toolName: "membersRemove", params: { userId: "usr_1" } });
    expect(leave.isError).toBe(true);
    expect((await tool(agent, "runTool", { toolName: "markersList" })).value).toEqual({ markers: [] });
  });

  test("a key that holds no scopes can neither read nor write", async () => {
    const agent = await withKey(await signedIn(), []);
    expect((await tool(agent, "runTool", createMarker)).isError).toBe(true);
    expect((await tool(agent, "runTool", { toolName: "markersList" })).value).toMatchObject({ error: { status: 403 } });
  });

  test("a signed-in person writes as they can in the app", async () => {
    expect((await tool(await signedIn(), "runTool", createMarker)).value).toMatchObject({ marker: { name: "Deploy api" } });
  });

  test("an unknown tool or argument says what to use instead", async () => {
    const session = await signedIn();
    const unknown = await tool(session, "runTool", { toolName: "dashboardList" });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain("dashboardsList");
    const tools = routeTools(resolvedSpec());
    const get = tools.find((t) => t.name === "dashboardsGet");
    if (!get) throw new Error("dashboardsGet missing");
    expect(() => requestForTool(get, { workspaceId: session.ws })).toThrow("needs `id`");
    expect(() => requestForTool(get, { workspaceId: session.ws, id: "d1", nope: 1 })).toThrow("does not take `nope`");
    expect(requestForTool(get, { workspaceId: session.ws, id: "a/b" })).toEqual({ method: "GET", path: `/api/v1/dashboards/${session.ws}/a%2Fb`, query: {} });
  });

  test("without the LOADER binding the code tools say so, and the others still work", async () => {
    const session = await signedIn();
    const result = await tool(session, "execute", { code: "async () => 1" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("LOADER");
  });
});

describe("code mode", () => {
  test("search runs code over the resolved document", async () => {
    const session = await signedIn();
    const { value } = await code(
      codeContext(session),
      "search",
      "async () => { const spec = await codemode.spec(); return Object.keys(spec.paths).filter((p) => p.includes('markers')); }",
    );
    expect(value).toEqual(expect.arrayContaining(["/api/v1/markers/{workspaceId}", "/api/v1/markers/{workspaceId}/{id}"]));
  });

  test("execute calls the API, refuses what the document does not list, and writes in a read-only session", async () => {
    const session = await signedIn();
    const read = await code(codeContext(session), "execute", "async () => codemode.request({ method: 'GET', path: '/api/v1/dashboards/{workspaceId}' })");
    expect(read.value).toEqual({ dashboards: [] });
    const explicit = await code(codeContext(session), "execute", `async () => codemode.request({ method: 'GET', path: '/api/v1/dashboards/${session.ws}' })`);
    expect(explicit.value).toEqual({ dashboards: [] });

    const missing = await code(codeContext(session), "execute", "async () => codemode.request({ method: 'GET', path: '/api/v1/dashboard' })");
    expect(JSON.stringify(missing.value)).toContain("not an operation");
    expect(JSON.stringify(missing.value)).toContain("/api/v1/dashboards");

    const write = "async () => codemode.request({ method: 'POST', path: '/api/v1/markers/{workspaceId}', body: { name: 'Deploy' } })";
    expect((await code(codeContext(session), "execute", write)).value).toMatchObject({ error: { status: 403 } });
    expect((await code(codeContext(session, true), "execute", write)).value).toMatchObject({ marker: { name: "Deploy" } });
  });

  test("a path that would resolve to another route is refused, so a read-only session cannot write through it", async () => {
    const session = await signedIn();
    const context = codeContext(session);
    const paths = [
      "/api/v1/queries/{workspaceId}/run/../../markers/{workspaceId}",
      "/api/v1/queries/{workspaceId}/%2e%2e/../markers/{workspaceId}",
      "/api/v1/markers/{workspaceId}#/run",
      "/api/v1\\\\markers/{workspaceId}",
      "/api/v1/mark\\ters/{workspaceId}",
      "//evil.example/api/v1/markers/{workspaceId}",
    ];
    for (const path of paths) {
      const { value } = await code(context, "execute", `async () => codemode.request({ method: 'POST', path: "${path}", body: { name: 'Deploy' } })`);
      expect(value).toMatchObject({ error: { status: 400 } });
    }
    const query = await code(context, "execute", "async () => codemode.request({ method: 'GET', path: '/api/v1/markers/{workspaceId}?limit=5' })");
    expect(query.value).toEqual({ markers: [] });
  });

  test("runCode chains tools and describes them", async () => {
    const session = await signedIn();
    const context = codeContext(session, true);
    const { value } = await code(
      context,
      "runCode",
      `async () => {
        await tools.markersCreate({ body: { name: "Deploy web", service: "web" } });
        const { markers } = await tools.markersList({});
        const [described] = await tools.__describe(["markersList"]);
        return { names: markers.map((m) => m.name), described: described.name, readOnly: described.readOnly };
      }`,
    );
    expect(value).toEqual({ names: ["Deploy web"], described: "markersList", readOnly: true });

    const failed = await code(context, "runCode", "async () => { throw new Error('boom'); }");
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain("boom");
  });
});

describe("helpers", () => {
  test("names come from operation ids, and refs resolve without looping", () => {
    expect(toolNameOf("alerts.rules.list")).toBe("alertsRulesList");
    expect(toolNameOf("telemetry.query")).toBe("telemetryQuery");
    const doc = { components: { schemas: { Node: { type: "object", properties: { child: { $ref: "#/components/schemas/Node" } } } } } };
    const resolved = resolveRefs({ $ref: "#/components/schemas/Node" }, doc) as { type: string; properties: { child: { description: string } } };
    expect(resolved.type).toBe("object");
    expect(resolved.properties.child.description).toContain("#/components/schemas/Node");
  });

  test("large results are cut with a note", () => {
    expect(budgeted({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(budgeted("x".repeat(200_000))).toContain("cut at 100000");
  });
});

describe("connected clients", () => {
  test("names the caller by key or by user id, never by email", () => {
    const user = { id: "user_1", email: "a@example.com", name: null, avatarUrl: null };
    const apiKey = { id: "key_1" } as ApiKey;
    expect(mcpCallerOf({ method: "api-key", user, apiKey })).toEqual({ caller: "key:key_1", auth: "api-key", tokenId: "key_1", email: null });
    expect(mcpCallerOf({ method: "session", user })).toEqual({ caller: "user:user_1", auth: "session", tokenId: null, email: null });
  });

  test("a notification gets 202, an unknown method an error, and initialize without a store no session header", async () => {
    const context = { allowWrites: false, executor: null, spec: async () => ({}), call: async () => ({ status: 200, body: null }) } satisfies McpContext;
    const rpc = (body: unknown) => handleMcp(new Request("https://app.example.com/mcp", { method: "POST", body: JSON.stringify(body) }), context);
    expect((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect(((await (await rpc({ jsonrpc: "2.0", id: 3, method: "nope" })).json()) as { error: { code: number } }).error.code).toBe(-32601);
    const res = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code", version: "1" } } });
    expect(res.headers.get(MCP_SESSION_HEADER)).toBeNull();
  });
});

describe("workspaces", () => {
  test("a session without ?workspace= names it per call, by id or slug", async () => {
    const session = { ...(await signedIn()), query: "" };
    const missing = await tool(session, "runTool", { toolName: "dashboardsList" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("workspaceId");
    expect((await tool(session, "runTool", { toolName: "dashboardsList", params: { workspaceId: session.ws } })).value).toEqual({ dashboards: [] });
    expect((await tool(session, "runTool", { toolName: "dashboardsList", params: { workspaceId: session.slug } })).value).toEqual({ dashboards: [] });
    expect((await tool(session, "runTool", { toolName: "workspacesList" })).value).toMatchObject({ workspaces: [{ id: session.ws }] });
  });

  test("another workspace answers as if it did not exist, in the URL or in a call", async () => {
    const session = await signedIn();
    const bob = await testMember(session.env, app, { email: "bob@example.com", name: "Bob" });
    const res = await mcpResponse({ ...session, query: `?workspace=${bob.workspace.slug}` }, "initialize", { protocolVersion: "2025-06-18" });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("Workspace not found");
    const bySlug = await tool(session, "runTool", { toolName: "dashboardsList", params: { workspaceId: bob.workspace.slug } });
    expect(bySlug.isError).toBe(true);
    expect(bySlug.text).toContain("Workspace not found");
    const byId = await tool(session, "runTool", { toolName: "dashboardsList", params: { workspaceId: bob.workspace.id } });
    expect(byId.value).toMatchObject({ error: { status: 403, message: "Workspace not found" } });
    // The refusal names the tool, never the path it filled in; the API's message is detail, for the audit trail.
    const denials = await sentEvents(session.env, "mcp_tool.denied");
    expect(denials.map((event) => event.data)).toContainEqual(expect.objectContaining({ tool: "dashboardsList", reason: "forbidden", detail: "Workspace not found" }));
    expect(JSON.stringify(denials)).not.toContain(bob.workspace.id);
  });

  test("an API key works in its own workspace and records its client there", async () => {
    const session = await signedIn();
    const ada = await testMember(session.env, app);
    const { secret, apiKey } = await createApiKey(session.env, { workspaceId: session.ws, ownerId: ada.user.id, name: "claude", scopes: [...ALL_PERMISSIONS] });
    const keySession = { ...session, headers: { authorization: `Bearer ${secret}` }, query: "" };
    const init = await mcpResponse(keySession, "initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code", version: "1" } });
    expect(init.headers.get(MCP_SESSION_HEADER)).toMatch(/^mcpc_/);
    expect((await tool(keySession, "runTool", { toolName: "dashboardsList" })).value).toEqual({ dashboards: [] });
    const clients = await getWorkspaceStub(session.env, session.ws).mcpClients.listMcpClients();
    expect(clients).toMatchObject([{ clientName: "claude-code", auth: "api-key", tokenId: apiKey.id, email: null }]);

    const other = (await (await ada.send("/api/v1/workspaces", "POST", { name: "Second one" })).json()) as { id: string };
    expect((await mcpResponse({ ...keySession, query: `?workspace=${other.id}` }, "initialize", {})).status).toBe(403);
  });

  test("a session's client is recorded in the workspace the URL names", async () => {
    const session = await signedIn();
    await mcp(session, "initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "cursor" } });
    const clients = await getWorkspaceStub(session.env, session.ws).mcpClients.listMcpClients();
    expect(clients).toMatchObject([{ clientName: "cursor", auth: "session", tokenId: null, email: null }]);
  });

  test("a session, each tool call and each refused write are internal events, and the API calls a tool makes are from origin mcp", async () => {
    const session = await signedIn();
    const agent = { "user-agent": "claude-code/1.0", "cf-connecting-ip": "203.0.113.7" };
    await mcp(session, "initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code", version: "1.0" } }, agent);
    await tool(session, "runTool", { toolName: "dashboardsList" }, agent);
    await tool(await withKey(session, getReadPermissionScopes()), "runTool", { toolName: "dashboardsCreate", params: { body: { name: "Overview" } } }, agent);
    await tool(session, "runTool", { toolName: "dashboardsCreate", params: { body: { name: "Overview" } } }, agent);

    const [created] = await sentEvents(session.env, "mcp_session.created");
    expect(created).toMatchObject({
      workspaceId: session.ws,
      origin: "mcp",
      actor: { type: "user" },
      resource: { type: "mcp_session" },
      data: { clientName: "claude-code", clientVersion: "1.0", protocolVersion: "2025-06-18" },
    });
    expect(created?.resource.id).toMatch(/^mcpc_/);
    const runs = await sentEvents(session.env, "mcp_tool.executed");
    expect(runs.map((event) => [event.data.tool, event.data.ok, event.data.calls])).toEqual([
      ["runTool", true, 1],
      ["runTool", false, 0],
      ["runTool", true, 1],
    ]);
    for (const event of runs) expect(event).toMatchObject({ workspaceId: session.ws, origin: "mcp" });
    const [denied] = await sentEvents(session.env, "mcp_tool.denied");
    expect(denied).toMatchObject({ workspaceId: session.ws, origin: "mcp", data: { tool: "dashboardsCreate", reason: "read_only_session" } });
    // The dashboard the agent made: origin mcp, with the agent's user agent and IP.
    const [dashboard] = await sentEvents(session.env, "dashboard.created");
    expect(dashboard).toMatchObject({ workspaceId: session.ws, origin: "mcp", context: { userAgent: "claude-code/1.0", clientIp: "203.0.113.7" } });
  });
});

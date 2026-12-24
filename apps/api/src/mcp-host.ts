import type { OpenAPIHono } from "@hono/zod-openapi";
import { isReadOnlyScopes } from "@loglane/store/permissions";
import { getWorkspace, getWorkspaceBySlug } from "@loglane/store/workspaces";
import type { Context } from "hono";
import type { Bindings, Variables } from "./bindings";
import { type CodeExecutor, type McpContext, type McpWorkspace, McpWorkspaceError } from "./mcp";
import { type OpenApiDocument, resolveDocument } from "./mcp-routes";
import { emitEvent, type EventInput } from "./events";
import { isAuthorisedForWorkspace, WORKSPACE_ACCESS_DENIED_DETAIL } from "./middleware/authorize";

type Env = { Bindings: Bindings; Variables: Variables };
type DocConfig = Parameters<OpenAPIHono<Env>["getOpenAPIDocument"]>[0];

// The headers that carry the agent's credential, passed on to each API call so the API authorises it as it
// would the agent itself. Origin goes too, so a browser session's cross-origin check still applies. The agent's
// user agent, IP and request id go too, so the events the API call emits say where the agent called from.
const FORWARDED = ["authorization", "cookie", "origin", "user-agent", "cf-connecting-ip", "cf-ray"];
const EXECUTION_TIMEOUT_MS = 30_000;

// The document only changes with a deploy, so one resolved copy serves every session of this isolate.
let resolved: Promise<OpenApiDocument> | null = null;

// The executor is loaded on first use: @cloudflare/codemode needs the Workers runtime.
function codeExecutor(env: Bindings): CodeExecutor | null {
  const loader = env.LOADER;
  if (!loader) return null;
  let executor: Promise<CodeExecutor> | null = null;
  return {
    execute: async (code, providers) => {
      executor ??= import("@cloudflare/codemode").then(({ DynamicWorkerExecutor }) => new DynamicWorkerExecutor({ loader, timeout: EXECUTION_TIMEOUT_MS }));
      return (await executor).execute(code, providers);
    },
  };
}

// A workspace id or slug, when the caller is a member of it (an API key: only its own workspace). Not a
// member and no such workspace answer the same, as the API does.
async function resolveWorkspace(c: Context<Env>, ref: string): Promise<McpWorkspace> {
  const found = ref.startsWith("ws_") ? await getWorkspace(c.env, ref) : await getWorkspaceBySlug(c.env, ref.trim().toLowerCase());
  if (!found) throw new McpWorkspaceError(WORKSPACE_ACCESS_DENIED_DETAIL);
  const apiKey = c.get("apiKey");
  if (apiKey && apiKey.workspaceId !== found.id) throw new McpWorkspaceError(`Token is not authorized for workspace ${found.id}`);
  const check = await isAuthorisedForWorkspace(c.env, { workspaceId: found.id, userId: c.get("user").id, apiKey, scopes: [] });
  if (check.error) throw new McpWorkspaceError(check.detail);
  return { id: check.workspace.id, slug: check.workspace.slug, name: check.workspace.name };
}

export function mcpContext(c: Context<Env>, app: OpenAPIHono<Env>, config: DocConfig): McpContext {
  const apiKey = c.get("apiKey");
  // The session's workspace: `?workspace=<id or slug>`, else an API key's own. Resolved once per request.
  let workspace: Promise<McpWorkspace | null> | null = null;
  const sessionWorkspace = () => {
    workspace ??= (async () => {
      const named = c.req.query("workspace")?.trim();
      if (named) return resolveWorkspace(c, named);
      return apiKey ? resolveWorkspace(c, apiKey.workspaceId) : null;
    })();
    return workspace;
  };
  return {
    workspace: sessionWorkspace,
    resolveWorkspace: async (ref) => (await resolveWorkspace(c, ref)).id,
    emit: (event) => {
      const sent = (async () => {
        const ws = await sessionWorkspace().catch(() => null);
        await emitEvent(c, { origin: "mcp", workspaceId: ws?.id ?? "", ...event } as EventInput);
      })();
      try {
        c.executionCtx.waitUntil(sent);
      } catch {
        // No execution context (a test calling the handler directly): the send still runs.
      }
    },
    allowWrites: !apiKey || !isReadOnlyScopes(apiKey.scopes),
    executor: codeExecutor(c.env),
    spec: () => {
      resolved ??= Promise.resolve(resolveDocument(app.getOpenAPIDocument(config) as unknown as OpenApiDocument));
      return resolved;
    },
    call: async (request) => {
      const url = new URL(request.path, c.req.url);
      for (const [key, value] of Object.entries(request.query ?? {})) {
        if (value !== undefined && value !== null) url.searchParams.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
      }
      const headers = new Headers({ "x-loglane-client": "mcp" });
      for (const name of FORWARDED) {
        const value = c.req.header(name);
        if (value) headers.set(name, value);
      }
      if (request.body !== undefined) headers.set("content-type", "application/json");
      const response = await app.request(
        url.toString(),
        { method: request.method, headers, body: request.body === undefined ? undefined : JSON.stringify(request.body) },
        c.env,
        c.executionCtx,
      );
      const text = await response.text();
      let body: unknown = text || null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {}
      return { status: response.status, body };
    },
    describe: async (tools) => {
      const { generateTypesFromJsonSchema } = await import("@cloudflare/codemode");
      return generateTypesFromJsonSchema(Object.fromEntries(tools.map((tool) => [tool.name, { description: tool.summary, inputSchema: tool.inputSchema as never }])));
    },
  };
}

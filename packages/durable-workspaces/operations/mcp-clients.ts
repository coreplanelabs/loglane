import { newId } from "@loglane/core";
import { desc, sql } from "drizzle-orm";
import { getDrizzleClient, type StoreEnv } from "../store";
import { type McpClientAuth, mcpClients } from "../schemas/mcp-clients";

export type McpCaller = { caller: string; auth: McpClientAuth; tokenId: string | null; email: string | null };

export type McpClient = {
  id: string;
  caller: string;
  auth: McpClientAuth;
  tokenId: string | null;
  email: string | null;
  clientName: string;
  clientVersion: string | null;
  protocolVersion: string | null;
  userAgent: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  sessions: number;
  toolCalls: number;
  lastTool: string | null;
};

const clip = (value: string | null | undefined, max: number) => (value ? value.slice(0, max) : null);

// An agent said hello: the row for this caller and client, created or brought up to date. Returns its id,
// which goes back to the agent as the session id.
export async function recordMcpInitialize(
  env: StoreEnv,
  caller: McpCaller,
  client: { name: string; version?: string | null; protocolVersion?: string | null; userAgent?: string | null },
): Promise<string> {
  const now = Date.now();
  const name = clip(client.name.trim(), 128) || "Unknown client";
  const rows = await getDrizzleClient(env)
    .insert(mcpClients)
    .values({
      id: newId("mcp_client", now),
      caller: caller.caller,
      auth: caller.auth,
      tokenId: caller.tokenId,
      email: caller.email,
      clientName: name,
      clientVersion: clip(client.version, 64),
      protocolVersion: clip(client.protocolVersion, 32),
      userAgent: clip(client.userAgent, 256),
      firstSeenAt: now,
      lastSeenAt: now,
      sessions: 1,
    })
    .onConflictDoUpdate({
      target: [mcpClients.caller, mcpClients.clientName],
      set: {
        clientVersion: clip(client.version, 64),
        protocolVersion: clip(client.protocolVersion, 32),
        userAgent: clip(client.userAgent, 256),
        lastSeenAt: now,
        sessions: sql`${mcpClients.sessions} + 1`,
      },
    })
    .returning({ id: mcpClients.id });
  return rows[0]?.id ?? "";
}

// A request in a known session: the client was seen now, and a tool call counts.
export async function recordMcpActivity(env: StoreEnv, id: string, caller: string, tool: string | null): Promise<void> {
  const set = tool ? { lastSeenAt: Date.now(), toolCalls: sql`${mcpClients.toolCalls} + 1`, lastTool: clip(tool, 64) } : { lastSeenAt: Date.now() };
  // The caller must match, so one key cannot bump another's client by guessing its session id.
  await getDrizzleClient(env).update(mcpClients).set(set).where(sql`${mcpClients.id} = ${id} AND ${mcpClients.caller} = ${caller}`);
}

export async function listMcpClients(env: StoreEnv, limit = 200): Promise<McpClient[]> {
  const rows = await getDrizzleClient(env)
    .select({
      id: mcpClients.id,
      // key:<api key id> or user:<user id>: who connected.
      caller: mcpClients.caller,
      auth: mcpClients.auth,
      tokenId: mcpClients.tokenId,
      email: mcpClients.email,
      clientName: mcpClients.clientName,
      clientVersion: mcpClients.clientVersion,
      protocolVersion: mcpClients.protocolVersion,
      userAgent: mcpClients.userAgent,
      firstSeenAt: mcpClients.firstSeenAt,
      lastSeenAt: mcpClients.lastSeenAt,
      sessions: mcpClients.sessions,
      toolCalls: mcpClients.toolCalls,
      lastTool: mcpClients.lastTool,
    })
    .from(mcpClients)
    .orderBy(desc(mcpClients.lastSeenAt))
    .limit(limit);
  // API keys live in D1, so the caller adds each key's name and whether it was revoked.
  return rows;
}

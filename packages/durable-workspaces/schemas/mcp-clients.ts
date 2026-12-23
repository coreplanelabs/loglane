import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export type McpClientAuth = "api-key" | "session" | "access" | "password";

// The agents that have connected to /mcp: one row per caller (an API key or a signed-in user) and client name, from the clientInfo an agent sends with `initialize`. The row's id rides in the
// Mcp-Session-Id header, so later calls in that session count against it.
export const mcpClients = sqliteTable(
  "mcp_clients",
  {
    id: text("id").primaryKey(),
    // "key:<token id>" or "user:<user id>" ("access:<email>" and "password" from before user accounts): who
    // connected, whatever the client.
    caller: text("caller").notNull(),
    auth: text("auth").$type<McpClientAuth>().notNull(),
    tokenId: text("token_id"),
    email: text("email"),
    clientName: text("client_name").notNull(),
    clientVersion: text("client_version"),
    protocolVersion: text("protocol_version"),
    userAgent: text("user_agent"),
    firstSeenAt: integer("first_seen_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    sessions: integer("sessions").notNull().default(0),
    toolCalls: integer("tool_calls").notNull().default(0),
    lastTool: text("last_tool"),
  },
  (table) => [uniqueIndex("mcp_clients_caller_client_unq").on(table.caller, table.clientName), index("mcp_clients_last_seen_idx").on(table.lastSeenAt)],
);

import type { Event } from "./event";

export const mcpEventTypes = ["mcp_session.created", "mcp_tool.executed", "mcp_tool.denied"] as const;

// An agent connected over MCP (its initialize call), and each tool it ran.
export type McpSessionCreated = Event<"mcp_session.created", "mcp_session", { clientName: string | null; clientVersion: string | null; protocolVersion: string | null }>;
export type McpToolExecuted = Event<"mcp_tool.executed", "mcp_tool", { tool: string; ok: boolean; durationMs: number; error: string | null; calls: number }>;
export type McpToolDenied = Event<"mcp_tool.denied", "mcp_tool", { tool: string; reason: string }>;

export type McpInternalEvent = McpSessionCreated | McpToolExecuted | McpToolDenied;

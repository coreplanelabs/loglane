import { AUTH_GUIDE_URL } from "../site";

// The coding agents, as the Loglane app's MCP page has them (apps/web/app/utils/mcp-agents.ts), against Loglane Cloud
// and a placeholder key. The prompt differs: here the reader may have no account, so the agent signs them up.
export interface CodingAgent {
  id: string;
  name: string;
  /** The mark on a dark page; `lightLogo` replaces it on a light one, where it would disappear. */
  logo: string;
  lightLogo?: string;
  /** Where the snippet goes: a file, or "Terminal" for a command. */
  file: string;
  snippet: string;
}

export const MCP_URL = "https://console.loglane.dev/mcp";
export const MCP_KEY_PLACEHOLDER = "llk_...";
const SERVER = "loglane";
const url = MCP_URL;
const key = MCP_KEY_PLACEHOLDER;

export const CODING_AGENTS: CodingAgent[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    logo: "/agents/claude.svg",
    file: "Terminal",
    snippet: `claude mcp add --transport http ${SERVER} ${url} \\\n  --header "Authorization: Bearer ${key}"`,
  },
  {
    id: "codex",
    name: "Codex",
    logo: "/agents/codex.svg",
    file: "~/.codex/config.toml",
    snippet: `[mcp_servers.${SERVER}]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${key}" }`,
  },
  {
    id: "cursor",
    name: "Cursor",
    logo: "/agents/cursor.svg",
    lightLogo: "/agents/cursor-light.svg",
    file: ".cursor/mcp.json",
    snippet: JSON.stringify({ mcpServers: { [SERVER]: { url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
  },
  {
    id: "opencode",
    name: "OpenCode",
    logo: "/agents/opencode.svg",
    lightLogo: "/agents/opencode-light.svg",
    file: "opencode.json",
    snippet: JSON.stringify({ mcp: { [SERVER]: { type: "remote", url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
  },
  {
    id: "copilot",
    name: "Copilot",
    logo: "/agents/copilot.svg",
    lightLogo: "/agents/copilot-light.svg",
    file: ".vscode/mcp.json",
    snippet: JSON.stringify({ servers: { [SERVER]: { type: "http", url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
  },
];

export const AGENT_PROMPT = `Connect yourself to Loglane, so you can query my logs, traces and metrics. Never print an API key in this chat, and never commit one.

1. If you have no Loglane API key, follow ${AUTH_GUIDE_URL}: sign me up and create my workspace, which returns a key, or have me approve you in the browser if I already have an account. Ask me for my email address, the code Loglane sends me and what to call the workspace.
2. Add a remote MCP server named "${SERVER}" at ${url} to your user-level configuration. Use Streamable HTTP and send the header "Authorization: Bearer <the API key>".
3. Connect to the server and confirm that it offers searchTools, runTool and runCode.
4. Use searchTools to find telemetryKeys, queriesList and dashboardsList, and run them to learn the field names and what the team already watches.
5. Use runCode with tools.telemetryQuery to summarise the last hour: the busiest services, the error rate per service, and the slowest endpoints by p90 duration. If the workspace has no events yet, offer to instrument this project.`;

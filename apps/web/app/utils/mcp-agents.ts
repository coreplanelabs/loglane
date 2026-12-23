// The coding agents the MCP page sets up, each with where its configuration goes and the snippet for it.
// Every snippet sends the API key as a bearer header; the placeholder stands in until a key is created.
export interface CodingAgent {
  id: string;
  name: string;
  /** The mark on a dark page; `lightLogo` replaces it on a light one where it would disappear. */
  logo: string;
  lightLogo?: string;
  /** Where the snippet goes: a file, or "Terminal" for a command. */
  file: string;
  snippet: (url: string, key: string) => string;
}

export const MCP_KEY_PLACEHOLDER = "llk_...";
const SERVER = "loglane";

export const CODING_AGENTS: CodingAgent[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    logo: "/agents/claude.svg",
    file: "Terminal",
    snippet: (url, key) => `claude mcp add --transport http ${SERVER} ${url} \\\n  --header "Authorization: Bearer ${key}"`,
  },
  {
    id: "codex",
    name: "Codex",
    logo: "/agents/codex.svg",
    file: "~/.codex/config.toml",
    snippet: (url, key) => `[mcp_servers.${SERVER}]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${key}" }`,
  },
  {
    id: "cursor",
    name: "Cursor",
    logo: "/agents/cursor.svg",
    lightLogo: "/agents/cursor-light.svg",
    file: ".cursor/mcp.json",
    snippet: (url, key) => JSON.stringify({ mcpServers: { [SERVER]: { url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
  },
  {
    id: "opencode",
    name: "OpenCode",
    logo: "/agents/opencode.svg",
    lightLogo: "/agents/opencode-light.svg",
    file: "opencode.json",
    snippet: (url, key) => JSON.stringify({ mcp: { [SERVER]: { type: "remote", url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
  },
  {
    id: "copilot",
    name: "Copilot",
    logo: "/agents/copilot.svg",
    lightLogo: "/agents/copilot-light.svg",
    file: ".vscode/mcp.json",
    snippet: (url, key) => JSON.stringify({ servers: { [SERVER]: { type: "http", url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
  },
];

// One prompt for any agent: it adds the server itself, checks the tools, and makes a first useful read.
export function agentPrompt(url: string, key: string): string {
  return `Add a remote MCP server named "${SERVER}" at ${url}. Use Streamable HTTP and send the header "Authorization: Bearer ${key}".

1. Connect to the server and confirm that it offers searchTools, runTool and runCode.
2. Use searchTools to find telemetryKeys, queriesList and dashboardsList, and run them to learn the field names and what the team already watches.
3. Use runCode with tools.telemetryQuery to summarise the last hour: the busiest services, the error rate per service, and the slowest endpoints by p90 duration.`;
}

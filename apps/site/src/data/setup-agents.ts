import { AUTH_GUIDE_URL, docs } from "../site";
import { MCP_URL } from "./agents";

// The coding agents "Set up with" can hand the setup prompt to, each through its own deep link. Desktop apps
// open through a custom URL scheme; Devin is a web app and opens in a new tab.
export interface SetupAgent {
  id: string;
  name: string;
  logo: string;
  lightLogo?: string;
  /** `{{prompt}}` is replaced by the URL-encoded prompt. */
  link: string;
  web?: boolean;
}

export const SETUP_AGENTS: SetupAgent[] = [
  { id: "claude-code", name: "Claude Code", logo: "/agents/claude.svg", link: "claude://code/new?q={{prompt}}" },
  { id: "codex", name: "Codex", logo: "/agents/codex.svg", link: "codex://new?prompt={{prompt}}" },
  { id: "cursor", name: "Cursor", logo: "/agents/cursor.svg", lightLogo: "/agents/cursor-light.svg", link: "cursor://anysphere.cursor-deeplink/prompt?text={{prompt}}" },
  { id: "zed", name: "Zed", logo: "/agents/zed.svg", lightLogo: "/agents/zed-light.svg", link: "zed://agent?prompt={{prompt}}" },
  { id: "devin", name: "Devin", logo: "/agents/devin.svg", link: "https://app.devin.ai/?prompt={{prompt}}", web: true },
];

export const SETUP_PROMPT = `Set up Loglane for me: sign me up, send this project's telemetry to it, and connect yourself so you can query it. Follow ${AUTH_GUIDE_URL} for the account, the workspace and the keys. Never print a key, token or password in this chat, and never commit one.

1. Sign me up and create my workspace. Ask me for my email address, the code Loglane sends me and what to call the workspace. If I already have an account, have me approve you in the browser instead. Creating the workspace returns an API key: use that one.
2. Add the Loglane MCP server at ${MCP_URL} to your user-level configuration with that key.
3. Create an ingest token with the key, and store it where this project keeps its secrets.
4. Instrument this project with OpenTelemetry, following ${docs("/send-data/opentelemetry")}. Read the ingest token from an environment variable.
5. Start the project, send it a request, and check that its events arrived.

When you're done, give me the link to my workspace, show me the diff, and tell me what's working and what's still left to do.`;

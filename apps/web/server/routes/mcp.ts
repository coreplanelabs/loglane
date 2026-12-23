import { defineEventHandler } from "h3";
// The MCP endpoint (Streamable HTTP, API-key bearer) lives on the api worker; this app's host serves it at /mcp.
export default defineEventHandler((event) => forwardToApi(event));

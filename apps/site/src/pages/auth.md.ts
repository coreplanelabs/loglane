import { AUTH_GUIDE } from "../data/auth-guide";

// loglane.dev/auth.md: how a coding agent signs someone up and gets its own API key, without a browser.
export const GET = () => new Response(AUTH_GUIDE, { headers: { "content-type": "text/markdown; charset=utf-8" } });

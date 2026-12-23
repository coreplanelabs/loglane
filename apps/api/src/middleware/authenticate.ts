import { createMiddleware } from "hono/factory";
import { authenticateRequest, emitSessionActivity, sessionCookie } from "../auth";
import { sameOrigin } from "../routes/auth";
import type { RouteEnv } from "../routes/types";
import * as logger from "@loglane/core/logger";

// Sets principal, user and apiKey from a session cookie or an API key, or 401.
// A browser session's writes must come from the app's own origin (CSRF).
export const authenticate = createMiddleware<RouteEnv>(async (c, next) => {
  const found = await authenticateRequest(c.req.raw, c.env, c.executionCtx);
  if (!found) return c.json({ message: "Unauthorized", reason: "unauthenticated" }, 401);
  const { principal } = found;
  if (principal.method === "session" && !["GET", "HEAD", "OPTIONS"].includes(c.req.method) && !sameOrigin(c)) {
    return c.json({ message: "Cross-origin request refused." }, 403);
  }
  if (found.renewed) c.header("Set-Cookie", sessionCookie(found.renewed, new URL(c.req.url).protocol === "https:"), { append: true });
  c.set("principal", principal);
  c.set("user", principal.user);
  c.set("apiKey", principal.method === "api-key" ? principal.apiKey : null);
  logger.tag("userId", principal.user.id);
  if (principal.method === "api-key") logger.tag("apiKeyId", principal.apiKey.id);
  if (found.renewed) await emitSessionActivity(c, found.renewed);
  await next();
});

// The routes a leaked API key must not reach (managing API keys, deleting workspaces) add this.
export const sessionOnly = createMiddleware<RouteEnv>(async (c, next) => {
  if (c.get("apiKey")) return c.json({ message: "API keys cannot do this. Use the Loglane UI." }, 403);
  await next();
});

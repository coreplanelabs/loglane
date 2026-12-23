import type { MiddlewareHandler } from "hono";
import type { PermissionString } from "@loglane/store/permissions";
import type { Bindings, Variables } from "../bindings";

export type RouteEnv = { Bindings: Bindings; Variables: Variables };

// What a feature's routes are guarded with: `authorize(scopes)` resolves the workspace from the path and
// checks the caller's scopes (it runs after `authenticate`, which app.ts applies to /api/v1/*), and
// `sessionOnly` refuses API keys for routes a leaked key must not reach.
export type RouteAuth = {
  authorize: (scopes: PermissionString[]) => MiddlewareHandler<RouteEnv>;
  sessionOnly: MiddlewareHandler<RouteEnv>;
};

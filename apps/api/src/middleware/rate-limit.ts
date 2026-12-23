import { createMiddleware } from "hono/factory";
import type { RouteEnv } from "../routes/types";

// Keyed by the API key, else the session cookie, else the client IP.
export const rateLimit = createMiddleware<RouteEnv>(async (c, next) => {
  const limiter = c.env.API_RATE_LIMITER;
  if (!limiter) return next();
  const credential = c.req.header("authorization") ?? c.req.header("x-api-key") ?? c.req.header("cookie")?.match(/loglane_session=([^;]+)/)?.[1];
  const key = credential ? `cred:${credential.slice(-24)}` : `ip:${c.req.header("cf-connecting-ip") ?? "unknown"}`;
  const { success } = await limiter.limit({ key });
  if (!success) return c.json({ message: "Too many requests. Try again in a minute." }, 429);
  await next();
});

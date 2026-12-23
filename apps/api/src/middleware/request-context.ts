import { sortableId } from "@loglane/core";
import * as logger from "@loglane/core/logger";
import { createMiddleware } from "hono/factory";
import type { RouteEnv } from "../routes/types";

// A request id (the cf-ray when there is one) and where the
// request came from, on every log line of the request.
export const requestContext = createMiddleware<RouteEnv>(async (c, next) => {
  const cf = (c.req.raw as Request & { cf?: IncomingRequestCfProperties }).cf;
  const requestId = c.req.header("cf-ray") ?? sortableId();
  c.set("requestId", requestId);
  c.header("x-request-id", requestId);
  logger.initWorker({
    requestId,
    method: c.req.method,
    path: c.req.path,
    colo: cf?.colo,
    country: cf?.country,
    city: cf?.city,
    userAgent: c.req.header("user-agent"),
    clientIp: c.req.header("cf-connecting-ip"),
  });
  await next();
});

// One line per request, once it has an answer.
export const logRequest = createMiddleware<RouteEnv>(async (c, next) => {
  const started = Date.now();
  await next();
  const status = c.res.status;
  const data = { status, durationMs: Date.now() - started, route: c.req.routePath };
  if (status >= 500) logger.error("Request failed", data);
  else logger.info("Request handled", data);
});

// The route's pattern rather than the concrete path, so logs group by route.
export const tagRoute = createMiddleware<RouteEnv>(async (c, next) => {
  logger.tag("route", c.req.routePath);
  await next();
});

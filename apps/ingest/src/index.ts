import * as logger from "@loglane/core/logger";
import { success } from "@loglane/core/http";
import { TelemetryReceptorsMetrics, type ReceptorKind } from "@loglane/receptors";
import { type BaseInternalEvent, withExecutionContext } from "@loglane/internal-events";
import type { IngestBindings } from "./bindings";
import { consumeInternalEventBatch } from "./internal-events";
import { handleHeartbeat, matchHeartbeat } from "./heartbeat";
import { handleHttp } from "./http";
import { handleOtelGrpc } from "./otel-grpc";
import { handleOtelHttp } from "./otel-http";
import { handleSentry, matchSentry } from "./sentry";

type Receptor = Exclude<ReceptorKind, "unknown">;

// One worker serves the three ingest hostnames. On a custom domain the subdomain picks the
// receptor; anywhere else (workers.dev, wrangler dev) a path prefix does:
//   events.<domain>/v1/<dataset>          or  /events/v1/<dataset>
//   events.<domain>/<dataset>/<service>/api/<n>/envelope, from the Sentry SDKs, or the same under /events/
//   otel.<domain>/v1/{traces,logs,metrics} or  /otel/v1/{traces,logs,metrics}
//   otel-grpc.<domain>                     or  any request with an application/grpc content type
export function route(request: Request): { receptor: Receptor; request: Request } | null {
  const url = new URL(request.url);
  const host = url.hostname;
  const contentType = request.headers.get("content-type") ?? "";
  if (host.startsWith("otel-grpc.") || contentType.startsWith("application/grpc")) return { receptor: "otel-grpc", request };
  if (host.startsWith("otel.")) return { receptor: "otel-http", request };
  if (host.startsWith("events.")) return { receptor: matchSentry(url.pathname) ? "sentry" : "http", request };
  for (const [prefix, receptor] of [
    ["/events/", "http"],
    ["/otel/", "otel-http"],
  ] as const) {
    if (url.pathname.startsWith(prefix)) {
      url.pathname = url.pathname.slice(prefix.length - 1);
      return { receptor: receptor === "http" && matchSentry(url.pathname) ? "sentry" : receptor, request: new Request(url, request) };
    }
  }
  return null;
}

export default {
  async fetch(request: Request, env: IngestBindings, ctx: ExecutionContext): Promise<Response> {
    return withExecutionContext(ctx, () =>
      logger.withLogContext(async () => {
        const url = new URL(request.url);
        if (request.method === "GET" && url.pathname === "/health") return success({ status: "ok" });
        const heartbeat = matchHeartbeat(request);
        if (heartbeat) return handleHeartbeat(request, env, heartbeat);
        const routed = route(request);
        if (!routed) return success({ message: "Loglane ingest. Send events to events.<domain>/v1/<dataset> or OTLP to otel.<domain>." }, 404);
        logger.initWorker({ service: "loglane-ingest", receptor: routed.receptor });
        const metrics = new TelemetryReceptorsMetrics(env, routed.receptor);
        try {
          switch (routed.receptor) {
            case "http":
              return await handleHttp(routed.request, env, ctx, metrics);
            case "sentry":
              return await handleSentry(routed.request, env, ctx, metrics);
            case "otel-http":
              return await handleOtelHttp(routed.request, env, ctx, metrics);
            case "otel-grpc":
              return await handleOtelGrpc(routed.request, env, ctx, metrics);
          }
        } finally {
          metrics.flush();
        }
      }),
    );
  },
  // loglane-internal-events: the audit trail.
  async queue(batch: MessageBatch<BaseInternalEvent>, env: IngestBindings, ctx: ExecutionContext): Promise<void> {
    return withExecutionContext(ctx, () =>
      logger.withLogContext(async () => {
        logger.initWorker({ service: "loglane-ingest", handler: "queue", queue: batch.queue });
        await consumeInternalEventBatch(env, batch, ctx);
      }),
    );
  },
} satisfies ExportedHandler<IngestBindings, BaseInternalEvent>;

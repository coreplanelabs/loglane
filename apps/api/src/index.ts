import * as logger from "@loglane/core/logger";
import { withExecutionContext } from "@loglane/internal-events";
import { app } from "./app";
import type { Bindings } from "./bindings";
import { runWorkspacePurge } from "./purge";
import { runRetention } from "./retention";
import { type AlertTickMessage, consumeAlertTicks } from "./alerts/scheduler";

export { LakeOps } from "./lake-ops";

export default {
  fetch(request, env, ctx) {
    return withExecutionContext(ctx, () =>
      logger.withLogContext(() => {
        logger.initWorker({ service: "loglane-api" });
        return app.fetch(request, env, ctx);
      }),
    );
  },
  // The daily cron: retention, and the purge of workspaces deleted 60 days ago. Alerts no longer run on a cron: see queue below.
  scheduled(controller, env, ctx) {
    ctx.waitUntil(
      withExecutionContext(ctx, () =>
        logger.withLogContext(async () => {
          logger.initWorker({ service: "loglane-api", handler: "scheduled", cron: controller.cron });
          const now = new Date(controller.scheduledTime);
          // Neither waits for the other or stops it.
          const results = await Promise.allSettled([runRetention(env, now), runWorkspacePurge(env, now)]);
          for (const result of results) if (result.status === "rejected") throw result.reason;
        }),
      ),
    );
  },
  // loglane-alerts: each workspace's object queues `{ workspaceId, at }` every minute while it has an enabled
  // alert rule or heartbeat, and this runs that workspace's tick.
  queue(batch, env, ctx) {
    return withExecutionContext(ctx, () =>
      logger.withLogContext(async () => {
        logger.initWorker({ service: "loglane-api", handler: "queue", queue: batch.queue });
        await consumeAlertTicks(env, batch.messages);
      }),
    );
  },
} satisfies ExportedHandler<Bindings, AlertTickMessage>;

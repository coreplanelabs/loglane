import * as logger from "@loglane/core/logger";
import type { BaseInternalEvent } from "./envelope";
import { type AnalyticsRecord, analyticsRecord, shipsToAnalytics } from "./analytics-record";

export type InternalEventSinks = {
  // Writes one workspace's events to its loglane-audit dataset. Throws when the write failed, so the
  // messages are retried.
  audit: (workspaceId: string, events: BaseInternalEvent[]) => Promise<void>;
  // Sends the allow-listed records to Polylane. Only Loglane Cloud has it: without it, events stay in the deployment.
  ship?: (records: AnalyticsRecord[]) => Promise<void>;
};

// The loglane-internal-events consumer. Each batch is split by workspace and written to each workspace's audit
// trail; a workspace whose write fails has its messages retried, the rest are acknowledged. Shipping happens
// once, for the messages being acknowledged, so a retry does not ship an event twice.
export async function consumeInternalEvents(
  messages: readonly Message<BaseInternalEvent>[],
  sinks: InternalEventSinks,
): Promise<{ audited: number; shipped: number; retried: number }> {
  const byWorkspace = new Map<string, Message<BaseInternalEvent>[]>();
  const done: Message<BaseInternalEvent>[] = [];
  for (const message of messages) {
    const event = message.body;
    if (!event || typeof event !== "object" || typeof event.type !== "string") {
      logger.warn("Dropped a malformed internal event", { id: message.id });
      message.ack();
      continue;
    }
    if (!event.workspaceId) {
      done.push(message);
      continue;
    }
    const list = byWorkspace.get(event.workspaceId) ?? [];
    list.push(message);
    byWorkspace.set(event.workspaceId, list);
  }

  let audited = 0;
  let retried = 0;
  await Promise.all(
    [...byWorkspace].map(async ([workspaceId, list]) => {
      try {
        await sinks.audit(
          workspaceId,
          list.map((message) => message.body),
        );
        audited += list.length;
        done.push(...list);
      } catch (error) {
        logger.error("Could not write internal events to the audit trail; retrying them", { workspaceId, count: list.length }, error);
        retried += list.length;
        for (const message of list) message.retry({ delaySeconds: Math.min(60, 5 * 2 ** Math.min(message.attempts, 4)) });
      }
    }),
  );

  const shipped = sinks.ship ? await shipRecords(done, sinks.ship) : 0;
  for (const message of done) message.ack();
  return { audited, shipped, retried };
}

async function shipRecords(messages: Message<BaseInternalEvent>[], ship: NonNullable<InternalEventSinks["ship"]>): Promise<number> {
  const records = messages
    .map((message) => message.body)
    .filter((event) => shipsToAnalytics(event.type))
    .map(analyticsRecord);
  if (!records.length) return 0;
  try {
    await ship(records);
    return records.length;
  } catch (error) {
    // Analytics loss only: the audit trail already has these, and retrying would write them there twice.
    logger.error("Could not ship internal events to Polylane", { count: records.length }, error);
    return 0;
  }
}

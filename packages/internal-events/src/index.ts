import { newId } from "@loglane/core";
import * as logger from "@loglane/core/logger";
import { BUILD_STAMP_KEY, type BuildStampEnv, buildStamp, withBuildStamp } from "./build-stamp";
import { defer } from "./defer";
import type { BaseInternalEvent } from "./envelope";
import type { InternalEvent } from "./schemas";

export * from "./envelope";
export * from "./schemas";
export { BUILD_STAMP_KEY, type BuildStamp, type BuildStampEnv, buildStamp, getBuildStamp, withBuildStamp } from "./build-stamp";
export { defer, withExecutionContext } from "./defer";

// Every emitter binds the loglane-internal-events queue. Its consumer (in loglane-ingest) writes each event to
// its workspace's loglane-audit dataset. Optional so tests and a worker that never
// emits need not bind it: without it events are logged and dropped.
export type InternalEventEmitterEnv = BuildStampEnv & { INTERNAL_EVENTS?: Queue<BaseInternalEvent> };

export interface EmitOptions {
  // Wait for the queue to accept the event, and throw if it refuses. Otherwise the send is deferred to the
  // invocation's waitUntil and retried, and a loss is logged, never thrown.
  awaitDelivery?: boolean;
}

// Queues cap a batch at 100 messages and 256 KB, and a single message at 128 KB.
const EMIT_BATCH_SIZE = 50;
const EMIT_BATCH_BYTES = 128 * 1024;
const MAX_EVENT_BYTES = 120 * 1024;

// Identity, timestamp and build stamp, applied in place, so the single and batched emitters cannot drift.
function stampEvent(env: BuildStampEnv, event: BaseInternalEvent, now: number): void {
  event.id = newId("internal_event");
  event.timestamp = event.timestamp || now;
  if (BUILD_STAMP_KEY in event.data) logger.warn("Event payload carries the reserved build key; the emitting build stamp replaces it", { type: event.type });
  event.data = withBuildStamp(event.data, buildStamp(env));
}

function estimateEventBytes(event: BaseInternalEvent): number {
  try {
    return JSON.stringify(event).length;
  } catch {
    return EMIT_BATCH_BYTES;
  }
}

// An event over the queue's message cap would be refused whole, so its payload is replaced by a note of what
// was dropped: the envelope (who did what to which resource) still arrives.
function fitEvent(event: BaseInternalEvent): BaseInternalEvent {
  const size = estimateEventBytes(event);
  if (size <= MAX_EVENT_BYTES) return event;
  logger.warn("Event payload is over the queue's message size; it is sent without its payload", { type: event.type, id: event.id, bytes: size });
  return { ...event, data: { [BUILD_STAMP_KEY]: event.data[BUILD_STAMP_KEY], truncated: true, bytes: size } };
}

// Said once per isolate: a worker deployed without the binding loses every event, which must not go unnoticed,
// but tests run without it on purpose.
let warnedUnbound = false;
function warnUnbound(): void {
  if (warnedUnbound || process.env.NODE_ENV === "test") return;
  warnedUnbound = true;
  logger.warn("Internal events are not sent: no INTERNAL_EVENTS queue is bound to this worker");
}

export async function emit(env: InternalEventEmitterEnv, event: InternalEvent | BaseInternalEvent, options?: EmitOptions): Promise<void> {
  const base = event as BaseInternalEvent;
  stampEvent(env, base, Date.now());
  const queue = env.INTERNAL_EVENTS;
  if (!queue) return warnUnbound();
  const send = () => queue.send(fitEvent(base));
  if (options?.awaitDelivery) {
    await send();
    return;
  }
  defer(send, `Event emission: ${base.type} ${base.id}`);
}

export const emitInternalEvent = emit;

// The same events, two subrequests per EMIT_BATCH_SIZE instead of one each, for a caller emitting an event per
// row of a bulk operation. Batches are bounded by bytes as well as count, so one large event cannot get the
// whole batch refused.
export async function emitMany(env: InternalEventEmitterEnv, events: (InternalEvent | BaseInternalEvent)[], options?: EmitOptions): Promise<void> {
  if (!events.length) return;
  const now = Date.now();
  const stamped = events.map((event) => {
    const base = event as BaseInternalEvent;
    stampEvent(env, base, now);
    return fitEvent(base);
  });
  const queue = env.INTERNAL_EVENTS;
  if (!queue) return warnUnbound();

  const batches: BaseInternalEvent[][] = [];
  let current: BaseInternalEvent[] = [];
  let currentBytes = 0;
  for (const event of stamped) {
    const size = estimateEventBytes(event);
    if (current.length > 0 && (current.length >= EMIT_BATCH_SIZE || currentBytes + size > EMIT_BATCH_BYTES)) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(event);
    currentBytes += size;
  }
  if (current.length > 0) batches.push(current);

  const sendBatch = (batch: BaseInternalEvent[]) => queue.sendBatch(batch.map((body) => ({ body })));
  if (options?.awaitDelivery) {
    for (const batch of batches) await sendBatch(batch);
    return;
  }
  // One deferral per batch, because defer retries a send that rejects: sharing one would resend batches the
  // queue already accepted.
  for (const batch of batches) defer(() => sendBatch(batch), `Event emission: ${batch[0]?.type} x${batch.length}`);
}

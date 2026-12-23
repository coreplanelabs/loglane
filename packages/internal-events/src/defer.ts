import { AsyncLocalStorage } from "node:async_hooks";
import * as logger from "@loglane/core/logger";

// Work that must outlive the response (sending an event) is handed to the
// invocation's waitUntil without every call site threading the ExecutionContext through. Each
// worker entry point (fetch, queue, scheduled) runs inside withExecutionContext.
type Waiter = Pick<ExecutionContext, "waitUntil">;
const storage = new AsyncLocalStorage<Waiter>();

export function withExecutionContext<T>(ctx: Waiter, run: () => T): T {
  return storage.run(ctx, run);
}

const RETRY_DELAYS_MS = [100, 400];

// A send that rejects is tried again twice, then logged: losing an event must never fail the request.
async function withRetries(work: () => Promise<unknown>, label: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await work();
      return;
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined) {
        logger.error("Deferred work failed", { label, attempts: attempt + 1 }, error);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export function defer(work: () => Promise<unknown>, label: string): void {
  const promise = withRetries(work, label);
  const ctx = storage.getStore();
  if (ctx) ctx.waitUntil(promise);
}

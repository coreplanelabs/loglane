import * as logger from "@loglane/core/logger";
import type { NeuronBindings } from "./bindings";

const WORKSPACE_ID_PREFIX = /^ws_[0-9a-z]+/;

// Every per-workspace object is named after its workspace: the bare id, or the id followed by a
// dot and the object's own key (a resource, a thread, an account).
export function workspaceIdFromObjectName(name: string | undefined): string | undefined {
  return name?.match(WORKSPACE_ID_PREFIX)?.[0];
}

export function objectLogIdentity(ctx: DurableObjectState): { workspaceId: string } | undefined {
  const workspaceId = workspaceIdFromObjectName(ctx.id?.name);
  return workspaceId ? { workspaceId } : undefined;
}

const wrappedPrototypes = new WeakSet<object>();

// Direct RPC calls land on the subclass's own prototype methods with no log context, so their logs
// carry no service, handler, or workspace. Each method opens a context only when it is the entry
// point: a call made inside a handler or another method keeps the caller's context. A sync method
// stays sync.
export function wrapDirectRpcMethods(instance: object, stopAt: object): void {
  let proto: object | null = Object.getPrototypeOf(instance);
  while (proto && proto !== stopAt && proto !== Object.prototype) {
    if (!wrappedPrototypes.has(proto)) {
      wrappedPrototypes.add(proto);
      for (const method of Object.getOwnPropertyNames(proto)) {
        if (method === "constructor") continue;
        const descriptor = Object.getOwnPropertyDescriptor(proto, method);
        if (!descriptor || typeof descriptor.value !== "function") continue;
        const original = descriptor.value as (...args: unknown[]) => unknown;
        Object.defineProperty(proto, method, {
          ...descriptor,
          value: function (this: { env?: NeuronBindings; ctx?: DurableObjectState } | undefined, ...args: unknown[]) {
            const env = this?.env;
            if (!env?.WORKER_NAME || !this?.ctx || logger.getTag("service")) return original.apply(this, args);
            const identity = objectLogIdentity(this.ctx);
            return logger.withLogContext(() => {
              logger.initNeuron(env, { handler: `rpc.${method}`, identity });
              return original.apply(this, args);
            });
          },
        });
      }
    }
    proto = Object.getPrototypeOf(proto);
  }
}

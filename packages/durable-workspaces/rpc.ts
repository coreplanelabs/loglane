import { toRpcError } from "@loglane/core";
import { RpcTarget } from "cloudflare:workers";
import type { StoreEnv } from "./store";

// biome-ignore lint/suspicious/noExplicitAny: operations take any arguments after the store.
type Operation = (env: StoreEnv, ...args: any[]) => unknown;
type Bound<M, K extends keyof M> = { [P in K]: M[P] extends (env: StoreEnv, ...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never };

const classes = new Map<string, new (env: StoreEnv, after?: (name: string) => void) => RpcTarget>();

// One RpcTarget per domain, whose methods are the named operations with the workspace's store bound as
// their first argument: `stub.dashboards.createDashboard(input)`. Only the names listed are reachable
// over RPC. An Exception thrown inside is encoded so the caller's stub can rebuild it (see stub.ts), and
// `after` runs once a call succeeds, for bookkeeping such as re-arming alert schedules.
export function bindOperations<M extends Record<string, unknown>, K extends keyof M & string>(
  key: string,
  module: M,
  names: readonly K[],
  env: StoreEnv,
  after?: (name: K) => void | Promise<void>,
): Bound<M, K> & RpcTarget {
  let Target = classes.get(key);
  if (!Target) {
    Target = class extends RpcTarget {
      readonly #env: StoreEnv;
      readonly #after?: (name: string) => void | Promise<void>;
      constructor(env: StoreEnv, after?: (name: string) => void | Promise<void>) {
        super();
        this.#env = env;
        this.#after = after;
      }
      async call(name: string, args: unknown[]) {
        if (!(names as readonly string[]).includes(name)) throw new Error(`No operation ${name}`);
        try {
          const result = await (module[name] as Operation)(this.#env, ...args);
          await this.#after?.(name);
          return result;
        } catch (error) {
          throw toRpcError(error);
        }
      }
    };
    Object.defineProperty(Target, "name", { value: `${key}Operations` });
    for (const name of names) {
      Object.defineProperty(Target.prototype, name, {
        value: function (this: { call: (name: string, args: unknown[]) => Promise<unknown> }, ...args: unknown[]) {
          return this.call(name, args);
        },
        writable: true,
        configurable: true,
      });
    }
    classes.set(key, Target);
  }
  return new Target(env, after as ((name: string) => void) | undefined) as Bound<M, K> & RpcTarget;
}

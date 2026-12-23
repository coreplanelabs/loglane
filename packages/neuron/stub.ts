import { fromRpcError } from "@loglane/core";

type NeuronStubMember<V> = V extends (...args: infer P) => infer R
  ? (...args: P) => Promise<Awaited<R>>
  : V extends Rpc.RpcTargetBranded
    ? NeuronStubMembers<V>
    : Promise<Awaited<V>>;

type NeuronStubMembers<T> = {
  [K in keyof T & string]: NeuronStubMember<T[K]>;
};

export type NeuronStub<T> = NeuronStubMembers<T> & Omit<DurableObjectStub, keyof T & string>;

export function getNeuronStub<T extends Rpc.DurableObjectBranded>(
  namespace: DurableObjectNamespace<T>,
  name: string,
  options?: DurableObjectNamespaceGetDurableObjectOptions,
): NeuronStub<T> {
  return namespace.get(namespace.idFromName(name), options) as unknown as NeuronStub<T>;
}

// Every call through the stub rebuilds an Exception the object threw (Workers RPC keeps only the message),
// so a 404 or 409 from inside the object reaches the route as the same 404 or 409.
function decoding<T>(parent: unknown, key: PropertyKey | null): T {
  const resolve = () => (key === null ? parent : (parent as Record<PropertyKey, unknown>)[key]);
  return new Proxy(() => {}, {
    get(_target, property) {
      // Not a thenable: awaiting the stub itself must not try to call it.
      if (property === "then") return undefined;
      return decoding(resolve(), property);
    },
    apply(_target, _this, args) {
      return (async () => {
        try {
          return await (parent as Record<PropertyKey, (...a: unknown[]) => unknown>)[key as PropertyKey](...args);
        } catch (error) {
          throw fromRpcError(error);
        }
      })();
    },
  }) as T;
}

export function decodingStub<T>(stub: T): T {
  return decoding<T>(stub, null);
}

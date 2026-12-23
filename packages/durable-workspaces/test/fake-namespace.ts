import { WORKSPACE_OPERATIONS } from "../operations/registry";
import type { StoreEnv } from "../store";
import { memoryKv, testDb } from "./store";

// A DurableWorkspace namespace for tests in other packages: each workspace id gets its own bun:sqlite
// database, and its getters call the same operations the real object exposes (operations/registry.ts),
// so getWorkspaceStub(env, id).dashboards.createDashboard(…) works without the Workers runtime.
export function fakeWorkspaceNamespace(shared: { KV?: KVNamespace; DO_INDEX?: D1Database; LOGLANE_SESSION_SECRET?: string } = {}): DurableObjectNamespace & {
  objects: Map<string, ReturnType<typeof fakeObject>>;
} {
  const objects = new Map<string, ReturnType<typeof fakeObject>>();
  const kv = shared.KV ?? memoryKv();
  return {
    objects,
    idFromName: (name: string) => ({ name, toString: () => name }),
    get: (id: { name: string }) => {
      let object = objects.get(id.name);
      if (!object) {
        object = fakeObject({ db: testDb(), workspaceId: id.name, KV: kv, DO_INDEX: shared.DO_INDEX, LOGLANE_SESSION_SECRET: shared.LOGLANE_SESSION_SECRET });
        objects.set(id.name, object);
      }
      return object;
    },
  } as unknown as DurableObjectNamespace & { objects: Map<string, ReturnType<typeof fakeObject>> };
}

function fakeObject(store: StoreEnv) {
  const state: { id?: string; deletedAt?: number } = {};
  const object: Record<string, unknown> = {
    store,
    state,
    init: async (id: string) => {
      state.id = id;
    },
    markDeleted: async (at: number) => {
      state.deletedAt = at;
    },
    purge: async (deletedAt: number) => {
      store.db = testDb();
      state.deletedAt = deletedAt;
    },
    getIdentity: async () => ({ id: state.id ?? store.workspaceId, createdAt: undefined, deletedAt: state.deletedAt }),
    status: async () => ({ status: "reachable" as const, timestamp: Date.now(), diskUsage: 0 }),
  };
  for (const [getter, { module, names }] of Object.entries(WORKSPACE_OPERATIONS)) {
    const bound: Record<string, unknown> = {};
    for (const name of names) bound[name] = (...args: unknown[]) => (module as Record<string, (...a: unknown[]) => unknown>)[name]?.(store, ...args);
    object[getter] = bound;
  }
  return object;
}

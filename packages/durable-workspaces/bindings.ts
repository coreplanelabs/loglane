import type { NeuronBindings } from "@loglane/neuron";

// What the DurableWorkspace needs from the worker that hosts it (apps/durable-object-proxies/workspace).
export interface DurableWorkspacesBindings extends NeuronBindings {
  KV: KVNamespace;
  DO_INDEX: D1Database;
  LOGLANE_SESSION_SECRET?: string;
}

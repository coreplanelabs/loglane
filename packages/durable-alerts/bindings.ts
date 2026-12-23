import type { NeuronBindings } from "@loglane/neuron";

export type AlertKind = "rule" | "heartbeat" | "endpoint";

// One message per due evaluation: the api worker's queue consumer runs it, because the query engine and
// delivery live there.
export interface AlertTickMessage {
  workspaceId: string;
  alertId: string;
  kind: AlertKind;
  at: number;
}

// What the DurableAlert needs from the worker that hosts it (apps/durable-object-proxies/alert).
export interface DurableAlertsBindings extends NeuronBindings {
  ALERTS_QUEUE: Queue<AlertTickMessage>;
}

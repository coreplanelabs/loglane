import { decodingStub, getNeuronStub, type NeuronStub } from "@loglane/neuron/stub";
import type { DurableAlert } from "./do";

export interface DurableAlertEnv {
  DurableAlert: DurableObjectNamespace<DurableAlert>;
}

export const alertObjectName = (workspaceId: string, alertId: string) => `${workspaceId}:${alertId}`;

// The object of one alert rule, heartbeat or endpoint in one workspace.
export function getAlertStub(env: DurableAlertEnv, workspaceId: string, alertId: string): NeuronStub<DurableAlert> {
  return decodingStub(getNeuronStub(env.DurableAlert, alertObjectName(workspaceId, alertId)));
}

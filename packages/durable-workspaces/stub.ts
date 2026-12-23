import { decodingStub, getNeuronStub, type NeuronStub } from "@loglane/neuron/stub";
import type { DurableWorkspace } from "./do";

export interface DurableWorkspaceEnv {
  DurableWorkspace: DurableObjectNamespace<DurableWorkspace>;
}

export function getWorkspaceStub(env: DurableWorkspaceEnv, workspaceId: string): NeuronStub<DurableWorkspace> {
  return decodingStub(getNeuronStub(env.DurableWorkspace, workspaceId));
}

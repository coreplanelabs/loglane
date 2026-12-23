import { getNeuronStub, type NeuronStub } from "@loglane/neuron/stub";
import type { DurableUser } from "./do";

export interface DurableUserEnv {
  DurableUser: DurableObjectNamespace<DurableUser>;
}

export function getUserStub(env: DurableUserEnv, userId: string): NeuronStub<DurableUser> {
  return getNeuronStub(env.DurableUser, userId);
}

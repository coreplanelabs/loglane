import type { AlertTickMessage } from "../bindings";
import * as ops from "../operations/alert";
import { testAlertDb } from "./db";

type Timing = ops.AlertTiming | null;

// A DurableAlert namespace for tests in other packages: each `<workspace>:<alert>` name gets its own
// bun:sqlite database and the same operations the real object runs. Nothing fires on its own: `timing`
// shows what the object would have scheduled, and `ticks` the evaluations it would have queued.
export function fakeAlertNamespace(): DurableObjectNamespace & {
  objects: Map<string, { timing: Timing }>;
  ticks: AlertTickMessage[];
} {
  const objects = new Map<string, ReturnType<typeof fakeObject>>();
  const ticks: AlertTickMessage[] = [];
  return {
    objects,
    ticks,
    idFromName: (name: string) => ({ name, toString: () => name }),
    get: (id: { name: string }) => {
      let object = objects.get(id.name);
      if (!object) {
        object = fakeObject(ticks);
        objects.set(id.name, object);
      }
      return object;
    },
  } as unknown as DurableObjectNamespace & { objects: Map<string, { timing: Timing }>; ticks: AlertTickMessage[] };
}

function fakeObject(ticks: AlertTickMessage[]) {
  let db = testAlertDb();
  const object = {
    timing: null as Timing,
    async tick() {
      const state = await ops.getState(db);
      if (!state) return;
      ticks.push({ workspaceId: state.workspaceId, alertId: ops.alertIdOf(state), kind: state.kind, at: Date.now() });
    },
    async apply(timing: ops.AlertTiming) {
      object.timing = timing;
      if (timing.now) await object.tick();
    },
    async reschedule() {
      const state = await ops.getState(db);
      if (state) object.timing = ops.timingFor(state);
    },
    configure: async (definition: ops.AlertDefinition) => {
      const { state, timing } = await ops.configure(db, definition, Date.now());
      await object.apply(timing);
      return state;
    },
    remove: async () => {
      db = testAlertDb();
      object.timing = null;
    },
    getState: () => ops.getState(db),
    saveRuleStates: (states: ops.AlertRuleState[], staleKeys: string[]) => ops.saveRuleStates(db, states, staleKeys),
    recordEvaluation: async (result: { at: number; error: string | null }) => {
      await ops.recordEvaluation(db, result);
      const state = await ops.getState(db);
      if (state?.kind === "heartbeat") object.timing = ops.timingFor(state);
    },
    setOpenIncident: (groupKey: string, incidentId: string | null) => ops.setOpenIncident(db, groupKey, incidentId),
    syncOpenIncidents: (openIncidents: Record<string, string>) => ops.syncOpenIncidents(db, openIncidents),
    setHeartbeatState: (patch: Parameters<typeof ops.setHeartbeatState>[1]) => ops.setHeartbeatState(db, patch),
    setQuiet: async (groupKey: string, at: number) => {
      await ops.setQuiet(db, groupKey, at);
      await object.reschedule();
    },
    recordCheck: (result: ops.EndpointResult, counters: Parameters<typeof ops.recordCheck>[2], alert: ops.EndpointAlert | null) => ops.recordCheck(db, result, counters, alert),
    endpointView: (options: Parameters<typeof ops.endpointView>[1]) => ops.endpointView(db, options),
    ping: async (params: { fail: boolean; at: number; token?: string }) => {
      const result = await ops.ping(db, params);
      if (!result) return null;
      await object.reschedule();
      if (result.evaluate) await object.tick();
      return result.heartbeat;
    },
  };
  return object;
}

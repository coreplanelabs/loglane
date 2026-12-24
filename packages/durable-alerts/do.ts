import { toRpcError } from "@loglane/core";
import { Neuron } from "@loglane/neuron";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { migrate } from "drizzle-orm/durable-sqlite/migrator";
import type { DurableAlertsBindings } from "./bindings";
import migrations from "./drizzle/migrations";
import * as ops from "./operations/alert";
import * as schema from "./schemas";

type DropDb<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest : never;

// One per alert rule, heartbeat monitor and Status page endpoint, named `<workspace id>:<alert id>` (see stub.ts). The
// workspace's object keeps the definitions and incidents; this one owns what changes on every evaluation
// (a rule's series counters, its last run and error; a heartbeat's pings and up/down; an endpoint's results and uptime) and its own schedule,
// so a workspace with many alerts never wakes its workspace object every minute. Its alarm queues the
// evaluation on loglane-alerts; the api worker runs it.
export class DurableAlert extends Neuron<DurableAlertsBindings> {
  private readonly db: ops.AlertDB;

  constructor(ctx: DurableObjectState, env: DurableAlertsBindings) {
    super(ctx, env);
    this.db = drizzle(ctx.storage, { schema, logger: false });
    ctx.blockConcurrencyWhile(async () => {
      await migrate(this.db as Parameters<typeof migrate>[0], migrations);
    });
  }

  protected override async recreateOwnSchema() {
    await migrate(this.db as Parameters<typeof migrate>[0], migrations);
  }

  // Exceptions cross RPC encoded, so the caller's stub rebuilds them (see @loglane/neuron/stub).
  private async run<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw toRpcError(error);
    }
  }

  // After every create and update of the rule or heartbeat: stores the definition and (re)schedules.
  async configure(definition: ops.AlertDefinition): Promise<ops.AlertState> {
    return this.run(async () => {
      const { state, timing } = await ops.configure(this.db, definition, Date.now());
      await this.applyTiming(timing);
      return state;
    });
  }

  // The rule or heartbeat was deleted (or its workspace is gone): no more schedule, nothing kept.
  async remove(): Promise<void> {
    await this.run(async () => {
      for (const schedule of [...this.getSchedules()]) await this.cancelSchedule(schedule.id);
      await this.clear();
    });
  }

  async getState(): Promise<ops.AlertState | null> {
    return this.run(() => ops.getState(this.db));
  }

  async saveRuleStates(states: ops.AlertRuleState[], staleKeys: string[]): Promise<void> {
    await this.run(() => ops.saveRuleStates(this.db, states, staleKeys));
  }

  // The api finished an evaluation. A heartbeat goes back to its own schedule, which drops the recheck.
  async recordEvaluation(result: { at: number; error: string | null }): Promise<void> {
    await this.run(async () => {
      await ops.recordEvaluation(this.db, result);
      const state = await ops.getState(this.db);
      if (state?.kind === "heartbeat") await this.applyTiming(ops.timingFor(state));
    });
  }

  async setOpenIncident(groupKey: string, incidentId: string | null): Promise<void> {
    await this.run(() => ops.setOpenIncident(this.db, groupKey, incidentId));
  }

  async syncOpenIncidents(openIncidents: Record<string, string>): Promise<void> {
    await this.run(() => ops.syncOpenIncidents(this.db, openIncidents));
  }

  async setHeartbeatState(patch: Parameters<typeof ops.setHeartbeatState>[1]): Promise<void> {
    // The schedule is set by recordEvaluation, once the whole check is done.
    await this.run(() => ops.setHeartbeatState(this.db, patch));
  }

  async setQuiet(groupKey: string, at: number): Promise<void> {
    await this.run(async () => {
      await ops.setQuiet(this.db, groupKey, at);
      await this.reschedule();
    });
  }

  // A heartbeat ping. Null when this is not an enabled heartbeat (the ingest worker answers 404).
  async ping(params: { fail: boolean; at: number; token?: string }) {
    return this.run(async () => {
      const result = await ops.ping(this.db, params);
      if (!result) return null;
      await this.reschedule();
      if (result.evaluate) await this.tick();
      return result.heartbeat;
    });
  }

  // The api finished one check of an endpoint. False when it was recorded before.
  async recordCheck(...args: DropDb<Parameters<typeof ops.recordCheck>>): Promise<boolean> {
    return this.run(() => ops.recordCheck(this.db, ...args));
  }

  async endpointView(...args: DropDb<Parameters<typeof ops.endpointView>>): Promise<ops.EndpointView | null> {
    return this.run(() => ops.endpointView(this.db, ...args));
  }

  // The schedule's callback: hands the evaluation to the api worker.
  async tick() {
    const state = await ops.getState(this.db);
    if (!state) return;
    if (state.kind === "heartbeat") await this.schedule(new Date(Date.now() + ops.HEARTBEAT_RECHECK_MS), "tick");
    await this.env.ALERTS_QUEUE.send({ workspaceId: state.workspaceId, alertId: ops.alertIdOf(state), kind: state.kind, at: Date.now() });
  }

  private async reschedule() {
    const state = await ops.getState(this.db);
    if (state) await this.applyTiming(ops.timingFor(state));
  }

  private async applyTiming(timing: ops.AlertTiming) {
    for (const schedule of [...this.getSchedules()]) await this.cancelSchedule(schedule.id);
    if ("every" in timing) await this.scheduleEvery(timing.every, "tick");
    else if ("at" in timing) await this.schedule(new Date(Math.max(timing.at, Date.now() + 1000)), "tick");
    if (timing.now) await this.tick();
  }
}

// The base class of every Durable Object:
// log context on every entry point, SQL failure logging, an alarm that re-arms after a failing tick,
// schedules that stop once the workspace is deleted, and a clear() that keeps the agents SDK's tables.
export * from "./stub";
import { Agent } from "agents";
import type { Connection, Schedule } from "agents";
import * as logger from "@loglane/core/logger";
import { RpcTarget } from "cloudflare:workers";
import type { NeuronBindings } from "./bindings";
import { objectLogIdentity, wrapDirectRpcMethods } from "./log-identity";
import { isSqliteCorruptError, storageErrorReason } from "./storage-errors";

export type { NeuronBindings } from "./bindings";

// When a recovered alarm tick's earliest schedule is already past due, re-arm this far ahead so recovery
// retries on a cadence rather than hot-looping the object.
const ALARM_RECOVERY_FLOOR_MS = 30_000;

// An object that deletes its own storage in its last alarm tick also drops the agents SDK's job table; the
// recovery path then reads `no such table`, which is the end state of a finished cleanup, not a fault.
const MISSING_SCHEDULE_TABLE_RE = /no such table:\s*cf_agents_(schedules|jobs)/i;

function isMissingScheduleTable(err: unknown): boolean {
  if (err instanceof Error && MISSING_SCHEDULE_TABLE_RE.test(err.message)) return true;
  const cause = err instanceof Error ? (err as Error & { cause?: unknown }).cause : undefined;
  return cause instanceof Error && MISSING_SCHEDULE_TABLE_RE.test(cause.message);
}

// The agents SDK gates its migration on a stored schema version: a KV key first, then a legacy
// cf_agents_state row. clear() keeps both so the retained schema stays current.
const SDK_SCHEMA_VERSION_KEY = "cf_agents:schema_version";
const SDK_SCHEMA_VERSION_ROW_ID = "cf_schema_version";

export class Neuron<Bindings extends NeuronBindings> extends Agent<Bindings> {
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);

    wrapDirectRpcMethods(this, Neuron.prototype);
    this._wrapRpcTargetGetters();
    this._wrapAlarm();

    const originalExec: SqlStorage["exec"] = this.ctx.storage.sql.exec.bind(this.ctx.storage.sql);
    this.ctx.storage.sql.exec = <T extends Record<string, SqlStorageValue>>(sql: string, ...params: unknown[]): SqlStorageCursor<T> => {
      try {
        return originalExec<T>(sql, ...params);
      } catch (error) {
        if (logger.isTransientPlatformError(error)) {
          logger.warn("Durable object sql interrupted by a transient platform error", { sql, class: this.constructor.name }, error);
        } else {
          logger.error("Durable object sql failed", { sql, class: this.constructor.name }, error);
        }
        throw error;
      }
    };
  }

  override validateStateChange(_nextState: unknown, source: Connection | "server") {
    if (source !== "server") throw new Error("Agent state changes only on the server");
  }

  // The agents SDK runs scheduled callbacks inside alarm(); one that throws propagates before the next alarm
  // is armed and freezes every schedule on the object. Re-arm after a failing tick. A platform failure is
  // re-thrown on purpose so the runtime's alarm retry re-runs the tick on a fresh instance.
  private _wrapAlarm() {
    const env = this.env;
    const originalAlarm = this.alarm.bind(this);
    this.alarm = () => {
      return logger.withLogContext(async () => {
        logger.initNeuron(env, { handler: "alarm", identity: objectLogIdentity(this.ctx) });
        try {
          await originalAlarm();
        } catch (error) {
          if (isSqliteCorruptError(error)) {
            logger.error("Durable Object alarm() hit corrupt storage; leaving the alarm disarmed", { class: this.constructor.name, reason: storageErrorReason(error) }, error);
            return;
          }
          if (logger.isTransientPlatformError(error)) {
            logger.warn("Durable Object alarm() hit a platform failure; re-throwing for the runtime's alarm retry", { class: this.constructor.name }, error);
            throw error;
          }
          logger.error("Durable Object alarm() threw; recovering by re-arming the next alarm", { class: this.constructor.name }, error);
        }
        await this._ensureAlarmArmed();
      });
    };
  }

  // Arms the alarm for the earliest pending schedule. A successful alarm() already re-arms, so this is a
  // no-op then; after a failed tick it restores the missing alarm. Subclasses call it from init() too.
  protected async _ensureAlarmArmed() {
    try {
      if ((await this.ctx.storage.getAlarm()) !== null) return;
      let schedules: Schedule[];
      try {
        schedules = this.getSchedules();
      } catch (error) {
        if (isMissingScheduleTable(error)) return;
        throw error;
      }
      if (schedules.length === 0) return;
      const earliestMs = Math.min(...schedules.map((schedule) => schedule.time * 1000));
      if (!Number.isFinite(earliestMs)) return;
      await this.ctx.storage.setAlarm(Math.max(earliestMs, Date.now() + ALARM_RECOVERY_FLOOR_MS));
    } catch (error) {
      if (isSqliteCorruptError(error)) {
        logger.error("Durable Object storage is corrupt; alarm recovery re-arm abandoned", { class: this.constructor.name, reason: storageErrorReason(error) }, error);
        return;
      }
      logger.error("Failed to re-arm Durable Object alarm during recovery", { class: this.constructor.name }, error);
    }
  }

  private static _patchedProtos = new WeakSet<object>();
  private static _patchedRpcProtos = new WeakSet<object>();

  // Operation classes are RpcTargets returned from getters (`stub.dashboards.create(...)`). Each of their
  // methods opens a log context naming the getter and method, so every RPC log carries its handler.
  private _wrapRpcTargetGetters() {
    const neuronProto = Neuron.prototype as object;

    let proto: object | null = Object.getPrototypeOf(this);
    while (proto && proto !== neuronProto && proto !== Object.prototype) {
      if (Neuron._patchedProtos.has(proto)) {
        proto = Object.getPrototypeOf(proto);
        continue;
      }
      Neuron._patchedProtos.add(proto);

      for (const key of Object.getOwnPropertyNames(proto)) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, key);
        if (!descriptor?.get) continue;
        const originalGetter = descriptor.get;

        Object.defineProperty(proto, key, {
          get() {
            const target = originalGetter.call(this);
            if (!(target instanceof RpcTarget)) return target;

            const { env, ctx } = this as { env: NeuronBindings; ctx: DurableObjectState };
            Object.defineProperty(target, "_neuronEnv", { value: env, configurable: true });
            Object.defineProperty(target, "_neuronIdentity", { value: objectLogIdentity(ctx), configurable: true });
            Object.defineProperty(target, "_neuronGetterKey", { value: key, configurable: true });

            const targetProto = Object.getPrototypeOf(target) as object;
            if (!Neuron._patchedRpcProtos.has(targetProto)) {
              Neuron._patchedRpcProtos.add(targetProto);
              for (const method of Object.getOwnPropertyNames(targetProto)) {
                if (method === "constructor") continue;
                const methodDesc = Object.getOwnPropertyDescriptor(targetProto, method);
                if (!methodDesc || typeof methodDesc.value !== "function") continue;
                const originalMethod = methodDesc.value as (...args: never[]) => unknown;
                Object.defineProperty(targetProto, method, {
                  value: function (this: { _neuronEnv?: NeuronBindings; _neuronGetterKey?: string; _neuronIdentity?: { workspaceId: string } }, ...args: never[]) {
                    const methodEnv = this._neuronEnv;
                    if (!methodEnv || logger.getTag("service")) return originalMethod.apply(this, args);
                    const getterKey = this._neuronGetterKey;
                    const identity = this._neuronIdentity;
                    return logger.withLogContext(() => {
                      logger.initNeuron(methodEnv, { handler: `rpc.${getterKey}.${method}`, identity });
                      return originalMethod.apply(this, args);
                    });
                  },
                  writable: true,
                  configurable: true,
                });
              }
            }
            return target;
          },
          configurable: true,
        });
      }
      proto = Object.getPrototypeOf(proto);
    }
  }

  // A deleted workspace's schedules stop at the alarm, not at each callback: the subclass answers
  // workspaceDeleted() and the tick cancels every row before any callback runs.
  protected async workspaceDeleted(): Promise<boolean> {
    return false;
  }

  override async alarm() {
    if (await this.workspaceDeleted()) {
      for (const connection of this.getConnections()) connection.close(1001, "Connection reset. Reconnect to continue.");
      const schedules = [...this.getSchedules()];
      for (const schedule of schedules) await this.cancelSchedule(schedule.id);
      logger.warn("Cancelled every schedule because the workspace is deleted", { class: this.constructor.name, cancelled: schedules.length });
      return;
    }
    for (const schedule of this.getSchedules()) {
      if (typeof (this as Record<string, unknown>)[schedule.callback] !== "function") {
        logger.warn("Cancelling orphaned schedule with missing callback", { callback: schedule.callback, id: schedule.id });
        await this.cancelSchedule(schedule.id);
      }
    }
    await super.alarm();
  }

  status() {
    return { status: "reachable" as const, timestamp: Date.now(), diskUsage: this.ctx.storage.sql.databaseSize };
  }

  // clear() drops every table the object owns; the agents SDK recreates only its own. A subclass whose RPCs
  // read its tables rebuilds that schema here.
  protected async recreateOwnSchema(): Promise<void> {}

  // Wipes everything this object owns and keeps the agents SDK's tables in place (rows go, tables stay), so
  // a still-live instance can keep scheduling without being evicted first.
  async clear() {
    for (const connection of this.getConnections()) connection.close(1001, "Connection reset. Reconnect to continue.");
    await this.ctx.storage.deleteAlarm();
    const tables = this.ctx.storage.sql
      .exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'")
      .toArray();
    for (const { name } of tables) {
      if (name === "cf_agents_state") {
        this.ctx.storage.sql.exec(`DELETE FROM "cf_agents_state" WHERE id <> ?`, SDK_SCHEMA_VERSION_ROW_ID);
      } else if (name.startsWith("cf_agent")) {
        this.ctx.storage.sql.exec(`DELETE FROM "${name}"`);
      } else {
        this.ctx.storage.sql.exec(`DROP TABLE IF EXISTS "${name}"`);
      }
    }
    for (;;) {
      const keys = [...(await this.ctx.storage.list({ limit: 128 })).keys()].filter((key) => key !== SDK_SCHEMA_VERSION_KEY);
      if (keys.length === 0) break;
      await this.ctx.storage.delete(keys);
    }
    this._ensureSchema();
    await this.recreateOwnSchema();
    logger.info("Durable Object storage cleared", { class: this.constructor.name, objectId: this.ctx.id.toString() });
  }
}

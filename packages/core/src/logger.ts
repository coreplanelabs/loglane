import { AsyncLocalStorage } from "node:async_hooks";

export type TagValue = string | number | boolean | null | undefined | Record<string, unknown> | unknown[];
export type Tags = Record<string, TagValue>;

const storage = new AsyncLocalStorage<{ tags: Tags }>();
const REDACTED = "[REDACTED]";
const SENSITIVE = /(authorization|cookie|password|passphrase|secret|privatekey|token$|apikey$)/i;

function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== "object") return value;
  if (depth > 12) return REDACTED;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack };
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SENSITIVE.test(k.replace(/[^a-z0-9]/gi, "")) ? REDACTED : redact(v, depth + 1, seen);
  }
  return out;
}

type Level = "info" | "warn" | "error";

function log(level: Level, message: string, data?: Record<string, unknown>, error?: unknown) {
  const record = redact({
    level,
    message,
    ...storage.getStore()?.tags,
    ...data,
    ...(error === undefined ? {} : { error }),
  });
  const line = JSON.stringify(record);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function info(message: string, data?: Record<string, unknown>) {
  log("info", message, data);
}

export function warn(message: string, data?: Record<string, unknown>, error?: unknown) {
  log("warn", message, data, error);
}

export function error(message: string, data?: Record<string, unknown>, err?: unknown) {
  log("error", message, data, err);
}

export function tag(key: string, value: TagValue) {
  const store = storage.getStore();
  if (store) store.tags[key] = value;
}

export function initWorker(tags: Tags) {
  const store = storage.getStore();
  if (store) Object.assign(store.tags, tags);
}

export function withLogContext<T>(fn: () => T): T {
  return storage.run({ tags: {} }, fn);
}

export function getTag(key: string): TagValue {
  return storage.getStore()?.tags[key];
}

// Errors the platform raises when it resets or moves an isolate or a Durable Object, not faults in our code.
const TRANSIENT_PLATFORM =
  /(Network connection lost|Durable Object reset|Durable Object is overloaded|internal error; reference|The Durable Object's code has been updated|storage operation exceeded timeout)/i;

export function isTransientPlatformError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return TRANSIENT_PLATFORM.test(message);
}

// The tags a Durable Object's handler logs with: its worker, the handler, and the workspace it serves.
export function initNeuron(env: { WORKER_NAME?: string }, context: { service?: string; handler: string; identity?: { workspaceId?: string; userId?: string } }) {
  initWorker({ service: context.service ?? env.WORKER_NAME, handler: context.handler, ...context.identity });
}

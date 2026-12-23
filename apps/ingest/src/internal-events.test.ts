import { expect, test } from "bun:test";
import { fakeWorkspaceNamespace } from "../../../packages/durable-workspaces/test/fake-namespace";
import { memoryKv } from "../../../packages/durable-workspaces/test/store";
import type { BaseInternalEvent } from "@loglane/internal-events";
import type { AnalyticsRecord } from "@loglane/internal-events/analytics-record";
import type { IngestBindings } from "./bindings";
import { consumeInternalEventBatch } from "./internal-events";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

function env(overrides: Partial<IngestBindings> = {}) {
  const KV = memoryKv();
  const rows: Record<string, unknown>[] = [];
  const queued: BaseInternalEvent[] = [];
  const bindings = {
    KV,
    DurableWorkspace: fakeWorkspaceNamespace({ KV }),
    TELEMETRY_PIPELINE: { send: async (batch: Record<string, unknown>[]) => void rows.push(...batch) },
    INTERNAL_EVENTS: {
      send: async (body: BaseInternalEvent) => void queued.push(body),
      sendBatch: async (messages: { body: BaseInternalEvent }[]) => void queued.push(...messages.map((m) => m.body)),
    },
    ...overrides,
  } as unknown as IngestBindings;
  return { bindings, rows, queued };
}

const event = (workspaceId: string, type = "dashboard.created"): BaseInternalEvent => ({
  id: `evt_${workspaceId}_${type}`,
  timestamp: Date.now(),
  type: type as BaseInternalEvent["type"],
  origin: "web",
  actor: { type: "user", id: "user_1", email: "ada@example.com" },
  workspaceId,
  resource: { type: "dashboard", id: "dsh_1" },
  context: { userAgent: null, colo: null, country: "GB", city: null, clientIp: "203.0.113.9", requestId: "r1" },
  data: { dashboard: { id: "dsh_1", name: "Checkout" } },
});

function batch(events: BaseInternalEvent[]) {
  const acks: string[] = [];
  return {
    acks,
    batch: {
      queue: "loglane-internal-events",
      messages: events.map((body) => ({ id: body.id, body, attempts: 1, timestamp: new Date(), ack: () => acks.push(body.id ?? ""), retry: () => {} })),
    } as unknown as MessageBatch<BaseInternalEvent>,
  };
}

test("each workspace's events land in its loglane-audit dataset, and the dataset's creation is itself an event", async () => {
  const { bindings, rows, queued } = env();
  const { batch: b, acks } = batch([event("ws_a"), event("ws_b"), event("", "user.login_failed")]);
  await consumeInternalEventBatch(bindings, b, ctx);
  expect(acks).toHaveLength(3);
  expect(rows.map((row) => [row.workspaceId, row.dataset])).toEqual([
    ["ws_a", "loglane-audit"],
    ["ws_b", "loglane-audit"],
  ]);
  expect(JSON.stringify(rows[0])).toContain("ada@example.com dashboard.created");
  expect(
    queued
      .filter((e) => e.type === "dataset.created")
      .map((e) => e.workspaceId)
      .sort(),
  ).toEqual(["ws_a", "ws_b"]);
});

test("without Polylane's binding nothing is shipped, and the audit trail is written", async () => {
  const { bindings, rows } = env();
  await consumeInternalEventBatch(bindings, batch([event("ws_a")]).batch, ctx);
  expect(rows).toHaveLength(1);
});

test("with Polylane's binding each batch is sent once, reduced to its allowed fields", async () => {
  const calls: AnalyticsRecord[][] = [];
  const { bindings, rows } = env({ POLYLANE_EVENTS: { record: async (records) => void calls.push(records) } });
  await consumeInternalEventBatch(bindings, batch([event("ws_a"), event("ws_b")]).batch, ctx);
  expect(rows).toHaveLength(2);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.map((record) => record.workspaceId).sort()).toEqual(["ws_a", "ws_b"]);
  expect(JSON.stringify(calls)).not.toMatch(/ada@example\.com|203\.0\.113\.9|Checkout/);
});

test("Polylane refusing a batch loses neither the audit trail nor the messages", async () => {
  const { bindings, rows } = env({
    POLYLANE_EVENTS: {
      record: async () => {
        throw new Error("Network connection lost");
      },
    },
  });
  const { batch: b, acks } = batch([event("ws_a")]);
  await consumeInternalEventBatch(bindings, b, ctx);
  expect(rows).toHaveLength(1);
  expect(acks).toHaveLength(1);
});

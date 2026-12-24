import { expect, test } from "bun:test";
import { newId } from "@loglane/core";
import { getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import type { Bindings } from "../bindings";
import { testEnv } from "../test-env";
import { type AlertMessage, deliver, signBody } from "./delivery";

// Destinations live in a workspace's object; deliver reads their secrets from it.
const WS = newId("workspace");
const env = (patch: Partial<Bindings> = {}): Bindings => testEnv(patch);
const createDestination = (e: Bindings, input: Parameters<ReturnType<typeof getWorkspaceStub>["alerts"]["createDestination"]>[0]) =>
  getWorkspaceStub(e, WS).alerts.createDestination(input);

const message: AlertMessage = {
  event: "incident.opened",
  deliveryId: "inc_1:dest_1:incident.opened:1000",
  sentAt: 1000,
  incident: {
    id: "inc_1",
    sourceKind: "rule",
    sourceId: "alr_1",
    ruleId: "alr_1",
    heartbeatId: null,
    title: "Errors",
    groupKey: '["api"]',
    groupLabel: "api",
    status: "open",
    severity: "critical",
    openedAt: 1000,
    resolvedAt: null,
    resolvedBy: null,
    lastNotifiedAt: null,
    acknowledgedAt: null,
    acknowledgedBy: null,
    lastValue: 42,
    threshold: 10,
  },
  source: { kind: "rule", id: "alr_1", name: "Errors", calculation: "count", comparator: "gt", threshold: 10, windowMinutes: 5 },
  links: { incident: "https://logs.example.com/acme/alerts/incidents/inc_1", source: "https://logs.example.com/acme/alerts/rules/alr_1" },
};

type Call = { url: string; init: RequestInit };
const recorder = (responses: Array<Response | Error>) => {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift() ?? new Response("ok");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
};
const noSleep = async () => {};

test("a webhook gets signed JSON with the event and a stable delivery id", async () => {
  const e = env();
  const { destination, signingSecret } = await createDestination(e, { type: "webhook", name: "Hook", url: "https://hooks.example.com/in" });
  const { calls, fetch } = recorder([new Response("ok", { status: 202 })]);
  const result = await deliver(e, WS, destination, message, { fetch, sleep: noSleep });
  expect(result).toEqual({ ok: true, status: 202, error: null, attempts: 1 });
  const call = calls[0] as Call;
  expect(call.url).toBe("https://hooks.example.com/in");
  const headers = call.init.headers as Record<string, string>;
  expect(headers["x-loglane-event"]).toBe("incident.opened");
  expect(headers["x-loglane-delivery"]).toBe(message.deliveryId);
  expect(headers["x-loglane-signature"]).toBe(await signBody(signingSecret as string, call.init.body as string));
  const payload = JSON.parse(call.init.body as string);
  expect(payload).toMatchObject({
    event: "incident.opened",
    incident: { id: "inc_1", severity: "critical", value: 42, groupLabel: "api" },
    source: { kind: "rule", name: "Errors" },
  });
  expect(payload.links.incident).toContain("/alerts/incidents/inc_1");
});

test("5xx and network errors are retried up to three times, 4xx is not", async () => {
  const e = env();
  const { destination } = await createDestination(e, { type: "slack", name: "Slack", url: "https://hooks.slack.com/services/x" });
  const retried = recorder([new Response("down", { status: 503 }), new TypeError("network"), new Response("ok")]);
  expect(await deliver(e, WS, destination, message, { fetch: retried.fetch, sleep: noSleep })).toMatchObject({ ok: true, attempts: 3 });
  expect(JSON.parse(retried.calls[2]?.init.body as string).text).toContain("[CRITICAL] Errors (api) is firing");

  const failing = recorder([new Response("no", { status: 500 }), new Response("no", { status: 500 }), new Response("no", { status: 500 })]);
  expect(await deliver(e, WS, destination, message, { fetch: failing.fetch, sleep: noSleep })).toMatchObject({ ok: false, status: 500, attempts: 3, error: "HTTP 500: no" });

  const refused = recorder([new Response("invalid_token", { status: 403 })]);
  expect(await deliver(e, WS, destination, message, { fetch: refused.fetch, sleep: noSleep })).toMatchObject({ ok: false, status: 403, attempts: 1 });
});

test("a request that hangs times out", async () => {
  const e = env();
  const { destination } = await createDestination(e, { type: "discord", name: "Discord", url: "https://discord.com/api/webhooks/x" });
  const hang = ((_url: string, init: RequestInit) =>
    new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as unknown as typeof fetch;
  const result = await deliver(e, WS, destination, message, { fetch: hang, sleep: noSleep, timeoutMs: 20, attempts: 1 });
  expect(result).toMatchObject({ ok: false, status: null, error: "No response within 0.02 s" });
});

test("email goes through the EMAIL binding, and says so when there is none", async () => {
  const sent: unknown[] = [];
  const EMAIL = {
    send: async (m: unknown) => {
      sent.push(m);
      return { messageId: "m1" };
    },
  } as unknown as SendEmail;
  const e = env({ EMAIL });
  const { destination } = await createDestination(e, { type: "email", name: "Ops", to: ["ops@example.com"] });
  expect(await deliver(e, WS, destination, message, { sleep: noSleep })).toMatchObject({ ok: true, attempts: 1 });
  expect(sent[0]).toMatchObject({ from: { email: "alerts@logs.example.com" }, to: ["ops@example.com"], subject: "[CRITICAL] Errors (api) is firing" });

  const without = await deliver({ ...e, EMAIL: undefined }, WS, destination, message, { sleep: noSleep });
  expect(without.ok).toBe(false);
  expect(without.error).toContain("EMAIL");

  const rejecting = { send: async () => Promise.reject(Object.assign(new Error("not allowed"), { code: "E_RECIPIENT_NOT_ALLOWED" })) } as unknown as SendEmail;
  expect(await deliver({ ...e, EMAIL: rejecting }, WS, destination, message, { sleep: noSleep })).toMatchObject({
    ok: false,
    attempts: 1,
    error: "E_RECIPIENT_NOT_ALLOWED: not allowed",
  });
});

test("the global fetch is called without a receiver, which Workers refuse", async () => {
  const e = env();
  const { destination } = await createDestination(e, { type: "webhook", name: "Hook", url: "https://hooks.example.com/in" });
  const original = globalThis.fetch;
  globalThis.fetch = async function (this: unknown) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    return new Response("ok");
  } as unknown as typeof globalThis.fetch;
  try {
    expect(await deliver(e, WS, destination, message, { sleep: noSleep })).toMatchObject({ ok: true, status: 200 });
  } finally {
    globalThis.fetch = original;
  }
});

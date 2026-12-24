import { trimTrailing } from "@loglane/core";
import type { AlertDestination, AlertIncident, DestinationSecret } from "@loglane/durable-workspaces/operations/alerts";
import { type DurableWorkspaceEnv, getWorkspaceStub } from "@loglane/durable-workspaces/stub";
import { COMPARATOR_SYMBOLS } from "./lifecycle";

// Sending one alert message to one destination: webhook (signed JSON), Slack and Discord incoming
// webhooks, and email through the optional `send_email` binding. Each send retries a few times with a
// short backoff inside the workspace's alert tick; there is no outbox to retry later. A destination's
// secret (its URL, a webhook's signing secret) is read, decrypted, from the workspace's object.

export type AlertEventType = "incident.opened" | "incident.renotified" | "incident.resolved" | "endpoint.down" | "endpoint.still_down" | "endpoint.recovered" | "test";

export type AlertSource =
  | {
      kind: "rule";
      id: string;
      name: string;
      calculation: string;
      comparator: keyof typeof COMPARATOR_SYMBOLS;
      threshold: number;
      windowMinutes: number;
    }
  | { kind: "heartbeat"; id: string; name: string; intervalSeconds: number; graceSeconds: number; lastPingAt: number | null }
  | { kind: "endpoint"; id: string; name: string; url: string; reason: string | null; alertingSince: number | null };

export interface AlertMessage {
  event: AlertEventType;
  // Stable per (incident or endpoint, destination, event, tick): retries reuse it, so receivers can deduplicate.
  deliveryId: string;
  sentAt: number;
  incident: AlertIncident | null;
  source: AlertSource | null;
  links: { incident: string | null; source: string | null };
}

export type DeliveryEnv = DurableWorkspaceEnv & {
  EMAIL?: SendEmail;
  ALERTS_EMAIL_FROM?: string;
  LOGLANE_DOMAIN: string;
  APP_URL?: string;
};

export interface DeliveryResult {
  ok: boolean;
  status: number | null;
  error: string | null;
  attempts: number;
}

export interface DeliveryOptions {
  attempts?: number;
  timeoutMs?: number;
  backoffMs?: number[];
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULTS = { attempts: 3, timeoutMs: 10_000, backoffMs: [500, 2_000] };

export const appBaseUrl = (env: Pick<DeliveryEnv, "APP_URL" | "LOGLANE_DOMAIN">) => trimTrailing(env.APP_URL ?? `https://${env.LOGLANE_DOMAIN}`, "/");

export function emailFrom(env: Pick<DeliveryEnv, "ALERTS_EMAIL_FROM" | "LOGLANE_DOMAIN">): string {
  return env.ALERTS_EMAIL_FROM ?? `alerts@${env.LOGLANE_DOMAIN}`;
}

// ---------- rendering ----------

const STATUS_WORDS: Record<AlertEventType, string> = {
  "incident.opened": "is firing",
  "incident.renotified": "is still firing",
  "incident.resolved": "is resolved",
  "endpoint.down": "is down",
  "endpoint.still_down": "is still down",
  "endpoint.recovered": "is back up",
  test: "test notification",
};

export function payloadOf(message: AlertMessage) {
  const { incident, source } = message;
  return {
    event: message.event,
    deliveryId: message.deliveryId,
    sentAt: new Date(message.sentAt).toISOString(),
    incident: incident && {
      id: incident.id,
      status: incident.status,
      severity: incident.severity,
      groupKey: incident.groupKey,
      groupLabel: incident.groupLabel,
      openedAt: new Date(incident.openedAt).toISOString(),
      resolvedAt: incident.resolvedAt ? new Date(incident.resolvedAt).toISOString() : null,
      acknowledged: incident.acknowledgedAt !== null,
      value: incident.lastValue,
      threshold: incident.threshold,
    },
    source,
    links: message.links,
  };
}

export function titleOf(message: AlertMessage): string {
  if (message.event === "test") return "Loglane test notification";
  const name = message.incident?.title ?? message.source?.name ?? "Alert";
  const group = message.incident?.groupLabel ? ` (${message.incident.groupLabel})` : "";
  const severity = message.incident ? `[${message.incident.severity.toUpperCase()}] ` : "";
  return `${message.event === "incident.resolved" ? "" : severity}${name}${group} ${STATUS_WORDS[message.event]}`;
}

export function linesOf(message: AlertMessage): string[] {
  if (message.event === "test") return ["This is a test from Loglane. If you can read it, the destination works."];
  const lines: string[] = [];
  const { incident, source } = message;
  if (source?.kind === "rule") {
    const value = incident?.lastValue === null || incident?.lastValue === undefined ? "no data" : String(incident.lastValue);
    lines.push(`${source.calculation} over the last ${source.windowMinutes} min: ${value} (alert when ${COMPARATOR_SYMBOLS[source.comparator]} ${source.threshold})`);
  }
  if (source?.kind === "heartbeat") {
    lines.push(source.lastPingAt ? `Last ping ${new Date(source.lastPingAt).toISOString()}` : "No ping received yet");
    lines.push(`Expected every ${source.intervalSeconds} s, with ${source.graceSeconds} s grace`);
  }
  if (source?.kind === "endpoint") {
    lines.push(source.url);
    if (source.reason) lines.push(source.reason);
    if (source.alertingSince) lines.push(`${message.event === "endpoint.recovered" ? "Was down" : "Down"} since ${new Date(source.alertingSince).toISOString()}`);
    if (message.links.source) lines.push(message.links.source);
  }
  if (incident) lines.push(`Opened ${new Date(incident.openedAt).toISOString()}`);
  if (message.links.incident) lines.push(message.links.incident);
  return lines;
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---------- signing ----------

export async function signBody(secret: string, body: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// ---------- sending ----------

type Attempt = { ok: boolean; status: number | null; error: string | null; retryable: boolean };

export function buildHttpRequest(
  destination: Pick<AlertDestination, "type">,
  secret: DestinationSecret,
  message: AlertMessage,
): { url: string; body: string; headers: Record<string, string> } | null {
  if (!secret.url) return null;
  const headers: Record<string, string> = { "content-type": "application/json", "user-agent": "loglane-alerts" };
  if (destination.type === "webhook") {
    headers["x-loglane-event"] = message.event;
    headers["x-loglane-delivery"] = message.deliveryId;
    return { url: secret.url, body: JSON.stringify(payloadOf(message)), headers };
  }
  const text = [titleOf(message), ...linesOf(message)].join("\n");
  if (destination.type === "slack") return { url: secret.url, body: JSON.stringify({ text }), headers };
  // Discord caps message content at 2000 characters.
  return { url: secret.url, body: JSON.stringify({ content: text.slice(0, 2000) }), headers };
}

async function attemptHttp(
  request: { url: string; body: string; headers: Record<string, string> },
  options: Required<Pick<DeliveryOptions, "timeoutMs" | "fetch">>,
): Promise<Attempt> {
  try {
    const response = await options.fetch(request.url, { method: "POST", headers: request.headers, body: request.body, signal: AbortSignal.timeout(options.timeoutMs) });
    if (response.ok) return { ok: true, status: response.status, error: null, retryable: false };
    const text = (await response.text().catch(() => "")).slice(0, 200);
    // 429 and 5xx may pass on a retry; any other 4xx will not.
    return { ok: false, status: response.status, error: `HTTP ${response.status}${text ? `: ${text}` : ""}`, retryable: response.status === 429 || response.status >= 500 };
  } catch (error) {
    const name = (error as Error)?.name;
    const reason = name === "TimeoutError" || name === "AbortError" ? `No response within ${options.timeoutMs / 1000} s` : String((error as Error)?.message ?? error);
    return { ok: false, status: null, error: reason, retryable: true };
  }
}

async function attemptEmail(env: DeliveryEnv, to: string[], message: AlertMessage): Promise<Attempt> {
  if (!env.EMAIL) return { ok: false, status: null, error: "Email is not set up: the api worker has no EMAIL (send_email) binding.", retryable: false };
  const title = titleOf(message);
  const lines = linesOf(message);
  try {
    await env.EMAIL.send({
      from: { email: emailFrom(env), name: "Loglane" },
      to,
      subject: title,
      text: lines.join("\n"),
      html: `<h2>${escapeHtml(title)}</h2>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}`,
    });
    return { ok: true, status: null, error: null, retryable: false };
  } catch (error) {
    const code = (error as { code?: string })?.code;
    const text = String((error as Error)?.message ?? error);
    return { ok: false, status: null, error: code ? `${code}: ${text}` : text, retryable: code === "E_RATE_LIMIT_EXCEEDED" || code === undefined };
  }
}

export async function deliver(env: DeliveryEnv, workspaceId: string, destination: AlertDestination, message: AlertMessage, options: DeliveryOptions = {}): Promise<DeliveryResult> {
  const attempts = options.attempts ?? DEFAULTS.attempts;
  const backoff = options.backoffMs ?? DEFAULTS.backoffMs;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let send: () => Promise<Attempt>;
  if (destination.type === "email") {
    const to = destination.config.to ?? [];
    send = () => attemptEmail(env, to, message);
  } else {
    let secret: DestinationSecret;
    try {
      secret = await getWorkspaceStub(env, workspaceId).alerts.readDestinationSecret(destination.id);
    } catch {
      return { ok: false, status: null, error: "The destination's URL could not be read. Edit it and enter the URL again.", attempts: 0 };
    }
    const request = buildHttpRequest(destination, secret, message);
    if (!request) return { ok: false, status: null, error: "The destination has no URL.", attempts: 0 };
    if (destination.type === "webhook" && secret.signingSecret) request.headers["x-loglane-signature"] = await signBody(secret.signingSecret, request.body);
    // Wrapped: called as `http.fetch(...)`, the global fetch would get `http` as its receiver, which Workers
    // refuse ("Illegal invocation").
    const http = { timeoutMs: options.timeoutMs ?? DEFAULTS.timeoutMs, fetch: options.fetch ?? (((input, init) => fetch(input, init)) as typeof fetch) };
    send = () => attemptHttp(request, http);
  }
  let last: Attempt = { ok: false, status: null, error: null, retryable: true };
  let made = 0;
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await sleep(backoff[Math.min(i - 1, backoff.length - 1)] ?? 0);
    last = await send();
    made = i + 1;
    if (last.ok || !last.retryable) break;
  }
  return { ok: last.ok, status: last.status, error: last.error, attempts: made };
}

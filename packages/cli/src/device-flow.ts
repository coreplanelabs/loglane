import type { ApiClient } from "./client";
import { CLIError, errorCode, ExitCode, mapApiError } from "./errors";

// The CLI's half of device login: the server issues a code, someone approves it in the browser, and the CLI polls
// until the server hands over a freshly minted API key.

export interface DeviceSession {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresAt: number | string;
  interval: number;
}

export interface MintedKey {
  apiKey: string;
  keyId: string;
  name: string;
  /** The workspace picked on approval: the key belongs to it and only reaches it. */
  workspaceId?: string;
  workspaceSlug?: string;
  workspaceName?: string;
}

export interface PollOptions {
  client: ApiClient;
  session: DeviceSession;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  onPending?: () => void;
}

export const SESSIONS_PATH = "/api/v1/cli/sessions";
export const TOKEN_PATH = "/api/v1/cli/sessions/token";

/** expiresAt as epoch ms, from epoch ms, epoch seconds or an ISO string. */
export function expiryMs(expiresAt: number | string, now: number): number {
  if (typeof expiresAt === "number") return expiresAt < 1e12 ? expiresAt * 1000 : expiresAt;
  if (/^\d+$/.test(expiresAt)) return expiryMs(Number(expiresAt), now);
  const parsed = Date.parse(expiresAt);
  return Number.isFinite(parsed) ? parsed : now + 10 * 60_000;
}

export async function startDeviceSession(client: ApiClient, clientName: string): Promise<DeviceSession> {
  const response = await client.raw({ method: "POST", path: SESSIONS_PATH, body: { clientName }, noAuth: true });
  if (response.status === 404) {
    throw new CLIError(
      `${client.url} does not support CLI login yet`,
      ExitCode.GENERAL,
      "Update the deployment, or create an API key in Settings and run `loglane login --api-key llk_…`",
    );
  }
  if (response.status === 429) throw new CLIError("Too many login attempts", ExitCode.QUOTA, "Try again shortly");
  if (!response.ok) throw mapApiError(response.status, response.body);
  const session = response.body as Partial<DeviceSession> | null;
  if (!session?.deviceCode || !session.userCode || !session.verificationUrl) throw new CLIError("The server's login response is missing fields", ExitCode.GENERAL);
  return {
    deviceCode: session.deviceCode,
    userCode: session.userCode,
    verificationUrl: session.verificationUrl,
    expiresAt: session.expiresAt ?? 0,
    interval: session.interval ?? 5,
  };
}

export async function pollForKey({ client, session, now, sleep, onPending }: PollOptions): Promise<MintedKey> {
  const deadline = expiryMs(session.expiresAt, now());
  let interval = Math.max(1, Number(session.interval) || 5) * 1000;
  for (;;) {
    if (now() >= deadline) break;
    await sleep(Math.min(interval, Math.max(0, deadline - now())));
    if (now() > deadline) break;
    const response = await client.raw({ method: "POST", path: TOKEN_PATH, body: { deviceCode: session.deviceCode }, noAuth: true });
    const code = errorCode(response.body);
    if (response.ok) {
      const key = response.body as Partial<MintedKey> | null;
      if (!key?.apiKey) throw new CLIError("The server approved the login but sent no key", ExitCode.GENERAL);
      return {
        apiKey: key.apiKey,
        keyId: key.keyId ?? "",
        name: key.name ?? "",
        ...(key.workspaceId ? { workspaceId: key.workspaceId, workspaceSlug: key.workspaceSlug, workspaceName: key.workspaceName } : {}),
      };
    }
    if (response.status === 428 || code === "authorization_pending") {
      onPending?.();
      continue;
    }
    if (code === "slow_down" || response.status === 429) {
      interval += 5000;
      continue;
    }
    if (response.status === 403 || code === "access_denied") throw new CLIError("The login was denied in the browser", ExitCode.AUTH, "Run `loglane login` again to retry");
    if (response.status === 410 || code === "expired_token") break;
    throw mapApiError(response.status, response.body);
  }
  throw new CLIError("The login code expired before it was approved", ExitCode.TIMEOUT, "Run `loglane login` again");
}

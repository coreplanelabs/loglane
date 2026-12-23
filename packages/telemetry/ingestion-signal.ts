import * as logger from "@loglane/core/logger";

// The time a workspace last ingested an event, kept in KV so the UI can tell "waiting for data"
// from "data is arriving" without a query. Each isolate writes it at most once a minute per workspace.
export const TELEMETRY_INGESTED_KEY = "telemetry-ingested";
export const TELEMETRY_SIGNAL_WRITE_INTERVAL_MS = 60_000;

export function telemetryIngestedKey(workspaceId: string): string {
  return `${TELEMETRY_INGESTED_KEY}:${workspaceId}`;
}

const recordedAt = new Map<string, number>();

export async function readTelemetryIngestedAt(kv: KVNamespace, workspaceId: string): Promise<number | null> {
  const stored = await kv.get(telemetryIngestedKey(workspaceId));
  if (stored === null) return null;
  const at = Number(stored);
  return Number.isFinite(at) ? at : null;
}

// Resolves to true when this write was the workspace's first: nothing was recorded before. Two isolates can both
// see that at once, so a caller acting on it must tolerate a duplicate.
export async function recordTelemetryIngested(kv: KVNamespace, workspaceId: string, now: number = Date.now()): Promise<boolean> {
  if (now - (recordedAt.get(workspaceId) ?? 0) < TELEMETRY_SIGNAL_WRITE_INTERVAL_MS) return false;
  const known = recordedAt.has(workspaceId);
  recordedAt.set(workspaceId, now);
  try {
    const first = !known && (await kv.get(telemetryIngestedKey(workspaceId))) === null;
    await kv.put(telemetryIngestedKey(workspaceId), String(now));
    return first;
  } catch (error) {
    recordedAt.delete(workspaceId);
    logger.error("Telemetry ingestion signal write failed", { workspaceId }, error);
    return false;
  }
}

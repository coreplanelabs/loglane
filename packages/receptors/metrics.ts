import * as logger from "@loglane/core/logger";

interface Bindings {
  RECEPTOR_METRICS?: AnalyticsEngineDataset;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
}

enum ReceptorMetricsEvent {
  incoming = "incoming",
  received = "received",
  dropped = "dropped",
  sent = "sent",
  error = "error",
  invalidToken = "invalidToken",
  invalidDataset = "invalidDataset",
  rateLimited = "rateLimited",
  ingested = "ingested",
}

// Column map of the receptor metrics Analytics Engine dataset:
// index1 workspace id ("unknown" before the token is known, so a bad token or an early rate limit is not
// in any workspace's numbers), blob1 event, blob2 token id ("unknown" before the token is known),
// blob3 dataset, blob4 error message, blob19 worker version, blob20 receptor kind; double1 count.
// `incoming` is written once the token is known, so a workspace's request count is its own requests.
export type ReceptorKind = "unknown" | "http" | "otel-http" | "otel-grpc" | "sentry";

// Counts are added up and written once, by flush(): Analytics Engine takes 250 points per invocation, the fast path
// uses up to 200 of them, and a large request is ingested in many batches that each count their events.
export class TelemetryReceptorsMetrics {
  private readonly pending = new Map<string, { workspaceId: string; count: number | undefined; blobs: string[] }>();
  private readonly dataset: AnalyticsEngineDataset | undefined;
  private workspaceId = "unknown";
  private readonly versionId: string;
  private readonly kind: ReceptorKind;

  constructor(env: Bindings, kind: ReceptorKind) {
    this.dataset = env.RECEPTOR_METRICS;
    this.versionId = env.CF_VERSION_METADATA?.id ?? "";
    this.kind = kind;
  }

  private logEvent(count: number | undefined, blobs: string[]) {
    const key = JSON.stringify([this.workspaceId, ...blobs]);
    const same = this.pending.get(key);
    if (same) same.count = (same.count ?? 0) + (count ?? 0);
    else this.pending.set(key, { workspaceId: this.workspaceId, count, blobs });
  }

  /** Writes the request's counts. It never throws: losing a count must not fail an ingest. */
  flush() {
    const points = [...this.pending.values()];
    this.pending.clear();
    try {
      for (const { workspaceId, count, blobs } of points) {
        const columns: (string | null)[] = [...blobs];
        columns[19] = this.kind;
        columns[18] = this.versionId;
        this.dataset?.writeDataPoint({ indexes: [workspaceId], doubles: count === undefined ? [] : [count], blobs: columns });
      }
    } catch (error) {
      logger.error("Could not write the receptor metrics", { count: points.length }, error);
    }
  }

  /** Attributes every later point to the workspace that owns the request's ingest token. */
  forWorkspace(workspaceId: string) {
    this.workspaceId = workspaceId;
  }

  incoming() {
    this.logEvent(1, [ReceptorMetricsEvent.incoming, "unknown"]);
  }

  sent(tokenId: string, dataset: string, count: number) {
    if (count < 1) return;
    this.logEvent(count, [ReceptorMetricsEvent.sent, tokenId, dataset]);
  }

  ingested(tokenId: string, dataset: string, count: number) {
    if (count < 1) return;
    this.logEvent(count, [ReceptorMetricsEvent.ingested, tokenId, dataset]);
  }

  dropped(tokenId: string, dataset: string | "unknown", count: number) {
    if (count < 1) return;
    this.logEvent(count, [ReceptorMetricsEvent.dropped, tokenId, dataset]);
  }

  received(tokenId: string, dataset: string | "unknown", count: number) {
    if (count < 1) return;
    this.logEvent(count, [ReceptorMetricsEvent.received, tokenId, dataset]);
  }

  error(tokenId: string, dataset: string | "unknown", message?: string, count?: number) {
    this.logEvent(count || 0, [ReceptorMetricsEvent.error, tokenId, dataset, message?.slice(0, 400) || ""]);
  }

  invalidToken() {
    this.logEvent(undefined, [ReceptorMetricsEvent.invalidToken, "unknown"]);
  }

  invalidDataset(tokenId: string, _dataset: string | "unknown") {
    this.logEvent(undefined, [ReceptorMetricsEvent.invalidDataset, tokenId]);
  }

  rateLimited(tokenId: string, count = 1) {
    this.logEvent(count, [ReceptorMetricsEvent.rateLimited, tokenId]);
  }
}

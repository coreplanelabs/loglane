import type { IngestDataset } from "@loglane/telemetry/models";
import type { Entry } from "@loglane/telemetry";

export interface OtelIngestData {
  dataset: IngestDataset;
  workspaceId: string;
  tokenId: string;
  events: Entry[];
  source: "otel/traces" | "otel/logs" | "otel/metrics" | "sentry";
}

export interface Scope {
  name: string;
  version: string;
}

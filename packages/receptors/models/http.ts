import type { IngestDataset } from "@loglane/telemetry/models";
import type { EcsLogJSON } from "./ecs-logs";
import type { FluentJSON } from "./fluent";

export interface HTTPIngestData {
  dataset: IngestDataset;
  workspaceId: string;
  tokenId: string;
  service?: string;
  events: HttpEvent[];
  source: HttpSource;
  headers: HeadersMetadata | null;
}

export interface HeadersMetadata {
  platform?: string;
  platformModel?: string;
  platformVersion?: string;
  country?: string;
  city?: string;
  timezone?: string;
  region?: string;
  deviceType?: string;
  deviceId?: string;
  browser?: string;
  os?: string;
  osVersion?: string;
  browserVersion?: string;
  library: string;
}

export interface BasicHttpEvent {
  namespace?: string;
  service?: string;
  eventTime?: string;
  eventSource?: string;
  library?: string;
  name?: string;
}

export interface VectorLogJson {
  timestamp?: string;
  message: string;
  [key: string]: unknown;
}

export type HttpSource = "http" | "http/fluent/docker" | "http/fluent/ecs-logs" | "http/fluent/k8s" | "http/vector" | "http/react-rum" | "syslog";

export type HttpEvent = BasicHttpEvent | FluentJSON | VectorLogJson | EcsLogJSON;

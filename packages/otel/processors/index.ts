import { opentelemetry } from "../generated/compiled";
import MetricsData = opentelemetry.proto.metrics.v1.MetricsData;
import TracesData = opentelemetry.proto.trace.v1.TracesData;
import LogsData = opentelemetry.proto.logs.v1.LogsData;
import type * as $protobuf from "protobufjs";
import * as logger from "@loglane/core/logger";
import { strFromU8 } from "fflate";
import { Exception } from "@loglane/core";

import type { IngestDataset } from "@loglane/telemetry/models";
import type { Entry } from "@loglane/telemetry";
import { logRecordsToEntries } from "./logs";
import { metricsToEntries } from "./metrics";
import type { Rejected } from "./shared";
import { spansToEntries } from "./traces";

export type OtelKind = "traces" | "logs" | "metrics";
export { logRecordsToEntries, spansToEntries };
export type { Rejected };

// `rejected` counts the spans, data points or log records left out because they are too large or malformed.
export function getEventsFromPayload(
  dataset: IngestDataset,
  contentType: string,
  rawData: string | Uint8Array,
  kind: OtelKind,
  rejected: Rejected = { count: 0 },
): Promise<Entry[]> {
  switch (kind) {
    case "traces":
      return spansToEntries(dataset, unmarshalPayload<TracesData>(contentType, rawData, TracesData.decode)?.resourceSpans, rejected);
    case "logs":
      return logRecordsToEntries(dataset, unmarshalPayload<LogsData>(contentType, rawData, LogsData.decode)?.resourceLogs, rejected);
    case "metrics":
      return metricsToEntries(dataset, unmarshalPayload<MetricsData>(contentType, rawData, MetricsData.decode)?.resourceMetrics, rejected);
    default:
      throw new Exception("Unknown otel protobuf data kind", 400, { kind, contentType, dataset: dataset.slug });
  }
}

type Decoder = (reader: $protobuf.Reader | Uint8Array, length?: number) => JSONable;
interface JSONable {
  toJSON(): { [k: string]: unknown };
}

export function unmarshalPayload<T>(contentType: string, input: string | Uint8Array, decoder: Decoder): T | undefined {
  try {
    if (contentType === "application/x-protobuf" || contentType === "application/grpc-web") {
      // base64 encoding
      if (typeof input === "string") {
        return decoder(Uint8Array.from(Buffer.from(input))).toJSON() as T;
      }
      // protobuf
      return decoder(input) as unknown as T;
    }

    if (input instanceof Uint8Array) {
      return JSON.parse(strFromU8(input)) as T;
    }

    if (input.startsWith("{") || input.startsWith("[")) {
      return JSON.parse(input) as T;
    }

    return JSON.parse(Buffer.from(input, "base64").toString());
  } catch (err) {
    logger.error("Failed to unmarshal the otel payload", { contentType, inputType: typeof input, constructor: input.constructor.name, head: input.toString().slice(20) }, err);
    throw err;
  }
}

import type { IngestDataset } from "@loglane/telemetry/models";
import type { Entry } from "@loglane/telemetry/models";
import { flatten } from "flat";
import { parseMixedJsonMessage } from "../parsers/serverless";
import { findErrorField, findLogLevelField, findTimestampField, getOverrides, getTracingMetadata, stringOrUndefined } from "@loglane/telemetry/operations";
import { parseLogLevel, parseTimestamp, produceSourceField } from "../parsers/syslog";
import { sortableId } from "@loglane/core";

export interface VectorLogJSON {
  timestamp?: string; //"2023-10-12T16:29:08.953038730Z",
  message: string;
  [key: string]: unknown;
}

export interface VectorIngestData {
  events: VectorLogJSON[];
  source: "http/vector";
}

export async function processVectorLogs(data: VectorIngestData, dataset: IngestDataset): Promise<Entry[]> {
  const { events } = data;
  const entries: Entry[] = [];
  for await (const event of events) {
    entries.push(getVectorEntry(dataset, event));
  }
  return entries;
}

export function getVectorEntry(dataset: IngestDataset, event: VectorLogJSON): Entry {
  const parsedUserMessage = parseMixedJsonMessage(event.message);
  const { message, ...vector } = event;
  const level = parseLogLevel(findLogLevelField(parsedUserMessage.data));
  const source = produceSourceField(parsedUserMessage);
  const { _entrypoint, _service } = getOverrides(source);
  const flatSource = flatten({
    ...source,
    $vector: vector,
  }) as Record<string, unknown>;

  const timestamp = event.timestamp ? parseTimestamp(event.timestamp) : findTimestampField(parsedUserMessage.data) || Date.now();
  return {
    _dataset: dataset.slug,
    _source: flatSource,
    _entrypoint: _entrypoint || "",
    _service: (flatSource["$vector.fly.app.name"] as string) || _service || "",
    _timestamp: timestamp,
    _insertId: sortableId("ascending", timestamp),
    _logLevel: level,
    ...getTracingMetadata(parsedUserMessage.data),
    _error: level === "error" ? findErrorField(source) || stringOrUndefined(source["@message"]) : undefined,
  };
}

import { flatten } from "flat";
import type { FluentJSON } from "../../models";
import type { IngestDataset } from "@loglane/telemetry/models";
import type { Entry } from "@loglane/telemetry/models";
import { parseMixedJsonMessage } from "../parsers/serverless";
import { parseLogLevel, parseTimestamp, produceSourceField } from "../parsers/syslog";
import { findErrorField, findLogLevelField, findTimestampField, getOverrides, getTracingMetadata, stringOrUndefined } from "@loglane/telemetry/operations";
import { sortableId } from "@loglane/core";

type FluentKubernetesLog = FluentJSON & {
  date: number;
  log?: string;
  kubernetes: {
    container_name: string;
    container_hash: string;
    container_image: string;
    namespace_name: string;
    pod_name: string;
    labels: { [key: string]: string };
    host: string;
  };
};

export interface FluentbitKubernetesIngestData {
  dataset: IngestDataset;
  events: FluentKubernetesLog[];
  source: "http/fluentbit/k8s";
}

export function kubernetesFluentProcessor(event: FluentKubernetesLog, dataset: IngestDataset): Entry | undefined {
  if (!event.log) {
    return;
  }
  const [_, rawDate, outputStream, entryOrigin, rawSource] = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z)\s(\w+)\s(.)\s([\S\s]+)/.exec(event.log) || [];
  const kubernetes = event.kubernetes || {};
  const parsedUserMessage = parseMixedJsonMessage(rawSource || event.log);
  const source = produceSourceField(parsedUserMessage);
  const level = parseLogLevel(findLogLevelField(parsedUserMessage.data));
  const { _entrypoint, _service } = getOverrides(source);
  const timestamp = Math.floor(event.date * 1000) || parseTimestamp(findTimestampField(parsedUserMessage.data), new Date(rawDate).valueOf());
  return {
    _dataset: dataset.slug,
    ...getTracingMetadata(parsedUserMessage.data),
    _entrypoint: kubernetes.namespace_name || _entrypoint || "",
    _timestamp: timestamp,
    _source: flatten({
      ...source,
      origin: entryOrigin,
      outputStream,
      $kubernetes: kubernetes,
    }),
    _service: kubernetes.container_name || _service,
    _insertId: sortableId("ascending", timestamp),
    _logLevel: level,
    _error: level === "error" ? findErrorField(source) || stringOrUndefined(source["@message"]) : undefined,
  };
}

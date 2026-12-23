import { flatten } from "flat";
import type { FluentJSON } from "../../models";
import { findErrorField, findLogLevelField, findTimestampField, getOverrides, getTracingMetadata, stringOrUndefined } from "@loglane/telemetry/operations";
import { parseMixedJsonMessage } from "../parsers/serverless";
import { parseLogLevel, produceSourceField } from "../parsers/syslog";
import { sortableId } from "@loglane/core";
import type { Entry } from "@loglane/telemetry/models";
import type { IngestDataset } from "@loglane/telemetry/models";

export interface LoglaneDockerLabels {
  namespace: string;
  service?: string;
}

export function extractLoglaneDockerLabels(obj?: FluentJSON): LoglaneDockerLabels {
  if (!obj) return { namespace: "", service: undefined };
  return {
    namespace: stringOrUndefined(obj["io.loglane.entrypoint"]) || "",
    service: stringOrUndefined(obj["io.loglane.service"]),
  };
}

export async function fluentdDockerProcessor(event: FluentJSON, dataset: IngestDataset): Promise<Entry> {
  const dockerLabels = extractLoglaneDockerLabels(event);
  const parsedUserMessage = parseMixedJsonMessage(event.log);
  const { log, ...$docker } = event;
  const source = produceSourceField(parsedUserMessage);
  const { _entrypoint, _service } = getOverrides(source);
  const timestamp = findTimestampField(parsedUserMessage.data) || Date.now();
  const level = parseLogLevel(findLogLevelField(parsedUserMessage.data));
  return {
    _dataset: dataset.slug,
    _source: flatten({
      ...source,
      $docker,
    }),
    _entrypoint: _entrypoint || dockerLabels.namespace || "",
    _service: _service || dockerLabels.service,
    _timestamp: timestamp,
    _insertId: sortableId("ascending", timestamp),
    ...getTracingMetadata(parsedUserMessage.data),
    _logLevel: level,
    _error: level === "error" ? findErrorField(source) || stringOrUndefined(source["@message"]) : undefined,
  };
}

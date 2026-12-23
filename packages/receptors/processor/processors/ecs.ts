import type { IngestDataset } from "@loglane/telemetry/models";
import type { FluentJSON } from "../../models";
import type { Entry } from "@loglane/telemetry/models";
import { sanitiseLog } from "../parsers/syslog";
import { findTimestampField, getErrorMetadata, getOverrides, getTracingMetadata, obfuscateBlockedField } from "@loglane/telemetry/operations";
import { sortableId } from "@loglane/core";

export interface EcsLogsIngestData {
  dataset: string;
  tokenId: string;
  environmentId: string;
  events: EcsLogJSON[];
  source: "fluent/ecs-logs";
}

export type EcsLogJSON = FluentJSON & {
  date?: number;
  source: string;
  container_id: string;
  container_name: string;
  ecs_cluster: string;
  ecs_task_arn?: string;
  ecs_task_definition?: string;
};

export async function fluentdECSProcessor(event: EcsLogJSON, dataset: IngestDataset): Promise<Entry> {
  const { account, region } = extractAccountIdAndRegionFromEcsTaskArn(event.ecs_task_arn);

  const sanitisedEvent = sanitiseLog(event as unknown as Record<string, unknown>);
  const source = obfuscateBlockedField(sanitisedEvent as Record<string, string | number | boolean>, dataset.settings?.scrub !== false);
  const timestamp = Number.isFinite(event.date) ? Math.round(Number(event.date) * 1000) : (findTimestampField(source) ?? Date.now());
  const insertId = sortableId("ascending", timestamp);

  const { _logLevel, _error } = getErrorMetadata(source);
  const { _entrypoint, _service } = getOverrides(source);

  return {
    _dataset: dataset.slug,
    _entrypoint: _entrypoint || event.ecs_task_definition?.split(":")[0] || "",
    _timestamp: timestamp,
    _source: source,
    _service: _service,
    ...getTracingMetadata(source),
    _insertId: insertId,
    _account: account,
    _region: region,
    _error: _error,
    _type: "container",
    _logLevel,
    _provider: "aws",
    _cloudService: "ecs",
  };
}

// The partition is not always `aws`: China is `aws-cn`, GovCloud `aws-us-gov`. An event without a task ARN
// (or with one of another shape) is kept, without an account and region.
function extractAccountIdAndRegionFromEcsTaskArn(arn?: string): { account?: string; region?: string } {
  const matches = /^arn:aws(?:-[a-z-]+)?:ecs:([^:]+):(\d+):task\/.+$/.exec(arn ?? "");
  return { account: matches?.[2], region: matches?.[1] };
}

import type { IngestDataset } from "@loglane/telemetry/models";
import type { Entry } from "@loglane/telemetry/models";
import { fluentdDockerProcessor } from "./docker";
import * as logger from "@loglane/core/logger";
import { type EcsLogsIngestData, fluentdECSProcessor } from "./ecs";
import { type FluentbitKubernetesIngestData, kubernetesFluentProcessor } from "./k8s";

export async function processFluent([fluentdSource]: string[], data: FluentLogsIngestData, dataset: IngestDataset): Promise<Entry[]> {
  switch (fluentdSource) {
    case "docker":
      return fluentProcessor(data, dataset, fluentdDockerProcessor);
    case "ecs-logs":
      return fluentProcessor(data as EcsLogsIngestData, dataset, fluentdECSProcessor);
    case "k8s":
      return fluentProcessor(data as FluentbitKubernetesIngestData, dataset, kubernetesFluentProcessor);
    default:
      logger.info("Unexpected fluent source type found in message.", { source: data.source });
      return [];
  }
}

export interface FluentLogsIngestData {
  events: FluentJSON[];
  source: string;
}

export interface FluentJSON {
  log: string;
  partial_message?: string;
  partial_id?: string;
  partial_ordinal?: string;
  partial_last?: string;
  source?: string;
  "io.loglane.entrypoint"?: string;
  "io.loglane.service"?: string;
}

export async function fluentProcessor<T extends FluentLogsIngestData>(
  data: T,
  dataset: IngestDataset,
  entryProcessor: (event: T["events"][number], dataset: IngestDataset) => Promise<Entry | undefined> | Entry | undefined,
): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const event of data.events) {
    // One event an adapter cannot read must not take the rest of the batch with it.
    try {
      const entry = await entryProcessor(event, dataset);
      if (entry) entries.push(entry);
    } catch (error) {
      logger.warn("Could not read a fluent event", { dataset: dataset.slug, source: data.source }, error);
    }
  }
  return entries;
}

export function isPartialFluentMessage(e: FluentJSON) {
  return !!e.partial_message;
}

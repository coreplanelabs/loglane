import type { IngestDataset } from "@loglane/telemetry/models";
import type { FluentJSON } from "./fluent";

export interface EcsLogsIngestData {
  dataset: IngestDataset;
  tokenId: string;
  events: EcsLogJSON[];
  source: "fluent/ecs-logs";
}
export type EcsLogJSON = FluentJSON & {
  date: number;
  time: string;
  source: string;
  container_id: string;
  container_name: string;
  ecs_cluster: string;
  ecs_task_arn: string;
  ecs_task_definition: string;
};

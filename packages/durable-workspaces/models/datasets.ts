import type { DatasetRule, ScrubDetector } from "@loglane/telemetry/datasets";
import type { SoftDeleteColumns } from "./soft-delete";
import type { datasets } from "../schemas/datasets";

export type DatasetRow = typeof datasets.$inferSelect;
// A row as the operations hand it out: its JSON read back defensively, and `enabled` derived from
// `disabledAt` (null while enabled).
export type Dataset = Omit<DatasetRow, "rules" | "scrubDetectors" | "scrubKeys" | SoftDeleteColumns> & {
  enabled: boolean;
  rules: DatasetRule[];
  scrubDetectors: ScrubDetector[];
  scrubKeys: string[];
};

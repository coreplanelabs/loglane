import type { OutlierSelection, OutliersResult, PatternCapture, PatternResult, SeriesPoint, TraceSummary } from "@loglane/telemetry/query";
import type { Marker } from "~/utils/markers-types";
import type { ExplorerQuery } from "~/utils/telemetry/query";
import type { TelemetryCalculation, TelemetryEvent } from "~/utils/telemetry/results";

// Shared query results: frozen when shared, served back by link (GET /api/public/snapshots/:token).

export const SNAPSHOT_VISIBILITIES = [
  { value: "public", label: "Anyone with the link", description: "No sign-in needed. They see the results, not the query." },
  { value: "members", label: "Members", description: "They sign in first, and can open the query in Explorer." },
] as const;
export type SnapshotVisibility = (typeof SNAPSHOT_VISIBILITIES)[number]["value"];
export const visibilityLabel = (value: SnapshotVisibility) => SNAPSHOT_VISIBILITIES.find((option) => option.value === value)?.label ?? value;

// What a snapshot froze: a query's results, one trace, or one request.
export type SnapshotKind = "results" | "trace" | "request";
export const SNAPSHOT_KIND_LABELS: Record<SnapshotKind, string> = { results: "Query results", trace: "Trace", request: "Request" };

// What the owner sees in Settings and after sharing.
export interface Snapshot {
  id: string;
  title: string;
  description: string | null;
  kind: SnapshotKind;
  visibility: SnapshotVisibility;
  path: string;
  tokenHint: string;
  sizeBytes: number;
  range: { from: number; to: number };
  hasOutliers: boolean;
  createdAt: number;
  createdBy: string | null;
  lastEditedBy?: string | null;
  expiresAt: number | null;
  lastViewedAt: number | null;
}

// What a link opens. `query` is there for everyone who can open it; `subject` (the trace or request id) for members only.
interface PublicSnapshotCommon {
  title: string;
  description: string | null;
  visibility: SnapshotVisibility;
  capturedAt: number;
  range: { from: number; to: number };
  /** The viewer is signed in to this Loglane: they can open the live query, trace or request. */
  member: boolean;
  // The snapshot's workspace, for a member's links to the live page (/<slug>/explore…).
  workspaceSlug?: string | null;
}
export interface PublicResultsSnapshot extends PublicSnapshotCommon {
  kind: "results";
  calculations: TelemetryCalculation[];
  outliers: { selection: OutlierSelection; result: OutliersResult } | null;
  query: ExplorerQuery | null;
  // Explorer's other tabs, frozen with the charts; null in snapshots taken before they were.
  requests: Record<string, TelemetryEvent[]> | null;
  traces: TraceSummary[] | null;
  events: { events: TelemetryEvent[]; series: SeriesPoint[]; count: number; hasMore: boolean } | null;
  patterns: PatternResult[] | null;
  // Each pattern's newest events and tokens, in the order of `patterns` (empty in older snapshots).
  patternDetails: Array<PatternCapture | null>;
  markers: Marker[];
  // Which lists were full when frozen (so may leave older entries out); null in older snapshots.
  capped: { requests: boolean; traces: boolean; requestEvents: boolean } | null;
  // The listed traces' spans and logs, by trace id, for those frozen whole: they open inside the snapshot.
  traceEvents: Record<string, TelemetryEvent[]>;
}
export interface PublicEventsSnapshot extends PublicSnapshotCommon {
  kind: "trace" | "request";
  events: TelemetryEvent[];
  truncated: boolean;
  subject: string | null;
}
export type PublicSnapshot = PublicResultsSnapshot | PublicEventsSnapshot;

type CreateCommon = { title: string; description: string | null; visibility: SnapshotVisibility; expiresAt: number | null; range: { from: number; to: number } };
export type CreateSnapshot =
  | (CreateCommon & { kind: "results"; query: ExplorerQuery; outliers: { selection: OutlierSelection } | null })
  | (CreateCommon & { kind: "trace"; traceId: string })
  | (CreateCommon & { kind: "request"; requestId: string });

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

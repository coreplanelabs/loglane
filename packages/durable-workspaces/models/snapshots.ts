import type { ExplorerQuery } from "@loglane/telemetry/explorer";
import type { OutlierSelection, OutliersResult, PatternCapture, PatternResult, SeriesPoint, TelemetryEvent, TraceSummary } from "@loglane/telemetry/query";
import type { Marker } from "./markers";
import type { querySnapshots, SnapshotKind, SnapshotVisibility } from "../schemas/snapshots";

export type SnapshotRow = typeof querySnapshots.$inferSelect;
export type { SnapshotKind, SnapshotVisibility };

// A snapshot as its owner sees it: never the hash or the sealed token, but the link's path, opened again.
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
  // User ids: who created it and who changed it last.
  createdBy: string | null;
  lastEditedBy: string | null;
  expiresAt: number | null;
  lastViewedAt: number | null;
}

// What the R2 object holds. Results: the query over an absolute window, and what it returned when it was
// shared (documents written before `kind` existed are results). A trace or a request: its events as they
// were, read once over `range`.
export interface ResultsSnapshotDocument {
  v: 1;
  kind?: "results";
  title: string;
  capturedAt: number;
  range: { from: number; to: number };
  query: ExplorerQuery;
  calculations: unknown[];
  outliers: { selection: OutlierSelection; result: OutliersResult } | null;
  // Explorer's other tabs, each read once over the same window (absent in snapshots taken before they were):
  // the requests and their events, the traces, and the first page of raw events with their histogram.
  requests?: Record<string, TelemetryEvent[]>;
  traces?: TraceSummary[];
  events?: { events: TelemetryEvent[]; series: SeriesPoint[]; count: number; hasMore: boolean };
  // The most frequent message patterns (absent in snapshots taken before patterns were frozen).
  patterns?: PatternResult[];
  // Each pattern's newest events and tokens, in the order of `patterns`, so a pattern opens inside the snapshot.
  patternDetails?: Array<PatternCapture | null>;
  // The markers in the window, drawn on the charts as they were.
  markers?: Marker[];
  // Which lists were full when frozen, so may have left older entries out: the requests, the traces, and the
  // requests' events (read together under one cap, so the oldest requests may be missing some).
  capped?: { requests: boolean; traces: boolean; requestEvents: boolean };
  // The listed traces' spans and logs, by trace id, for those read whole: they open inside the snapshot.
  traceEvents?: Record<string, TelemetryEvent[]>;
}

export interface EventsSnapshotDocument {
  v: 1;
  kind: "trace" | "request";
  title: string;
  capturedAt: number;
  range: { from: number; to: number };
  /** The trace id, or the request id. */
  subject: string;
  events: TelemetryEvent[];
  /** More events matched than a snapshot keeps. */
  truncated: boolean;
}

export type SnapshotDocument = ResultsSnapshotDocument | EventsSnapshotDocument;

import type { issues } from "../schemas/issues";

export type { IssueStatus } from "../schemas/issues";

export type Issue = typeof issues.$inferSelect;

// What one ingest batch saw of one fingerprint, written by `recordIssueOccurrences`.
export interface IssueOccurrenceBatch {
  id: string;
  fingerprint: string;
  dataset: string;
  service: string | null;
  exceptionType: string;
  // The latest occurrence's message, frame, stack and trace.
  message: string;
  culprit: string | null;
  stacktrace: string | null;
  traceId: string | null;
  spanId: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  count: number;
}

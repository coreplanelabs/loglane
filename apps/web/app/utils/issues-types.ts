import type { ExplorerQuery, TimeRange } from "~/utils/telemetry/query";
import type { StatusMeta } from "~/utils/status-text";
import { STATUS_TONE } from "~/utils/status-text";

// The shapes of the issues API (apps/api/src/routes/issues.ts), as the web app reads them.

export const ISSUE_STATUSES = ["open", "resolved", "ignored"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];
export type IssueSort = "last_seen" | "count";

// The attribute the ingest worker stamps on every occurrence of an issue (packages/receptors/processor/issues.ts).
export const ISSUE_ID_ATTRIBUTE = "$metadata.issueId";

export interface Issue {
  id: string;
  fingerprint: string;
  dataset: string;
  service: string | null;
  exceptionType: string;
  message: string;
  culprit: string | null;
  stacktrace: string | null;
  lastTraceId: string | null;
  lastSpanId: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  count: number;
  status: IssueStatus;
  resolvedAt: number | null;
  regressedAt: number | null;
  regressionCount: number;
  version: number;
  updatedAt: number;
}

export interface IssueListParams {
  status?: IssueStatus;
  service?: string;
  dataset?: string;
  q?: string;
  sort?: IssueSort;
  limit?: number;
  cursor?: string;
}

export interface IssuePage {
  issues: Issue[];
  nextCursor: string | null;
}

export const ISSUE_TABS = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
  { value: "ignored", label: "Ignored" },
  { value: "all", label: "All" },
] as const;
export type IssueTab = (typeof ISSUE_TABS)[number]["value"];

export function issueTabFrom(value: unknown): IssueTab {
  return ISSUE_TABS.some((tab) => tab.value === value) ? (value as IssueTab) : "open";
}

// A regressed issue reads as such until someone changes its status.
export function issueStatusMeta(issue: Pick<Issue, "status" | "regressedAt" | "resolvedAt">): StatusMeta {
  if (issue.status === "resolved") return { label: "Resolved", hint: "It reopens by itself if it happens again.", icon: "i-lucide-circle-check", class: STATUS_TONE.success };
  if (issue.status === "ignored")
    return { label: "Ignored", hint: "Occurrences are still counted, but it stays out of the open list.", icon: "i-lucide-circle-slash", class: STATUS_TONE.muted };
  if (issue.regressedAt && (!issue.resolvedAt || issue.regressedAt > issue.resolvedAt))
    return { label: "Regressed", hint: "It happened again after it was resolved.", icon: "i-lucide-rotate-ccw", class: STATUS_TONE.warning };
  return { label: "Open", hint: "Still happening, or not looked at yet.", icon: "i-lucide-circle-dot", class: STATUS_TONE.error };
}

export function issueTitle(issue: Pick<Issue, "exceptionType" | "message">): string {
  return issue.message && issue.message !== issue.exceptionType ? `${issue.exceptionType}: ${issue.message}` : issue.exceptionType;
}

// The explorer query for an issue's occurrences: every event carrying its id, over all datasets. The
// attribute is not in the Analytics Engine column map, so the API runs it on the lake.
export function issueOccurrencesQuery(issueId: string, range: TimeRange, view: "calculations" | "events"): ExplorerQuery {
  return {
    view,
    range,
    datasets: [],
    calculations: view === "calculations" ? [{ operator: "count" }] : [],
    filters: [{ key: ISSUE_ID_ATTRIBUTE, type: "string", operation: "eq", value: issueId }],
    filterCombination: "and",
    groupBys: [],
  };
}

export function formatCount(count: number): string {
  return new Intl.NumberFormat("en", { notation: count >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(count);
}

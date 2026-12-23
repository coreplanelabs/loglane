import type { markers } from "../schemas/markers";

export type MarkerRow = typeof markers.$inferSelect;

// The suggested marker types; any other short string is accepted too.
export const MARKER_TYPES = ["deployment", "release", "incident", "config", "custom"] as const;

// How a deploy or rollout went, when the caller knows. Null when it does not apply (an incident, a note).
export const MARKER_STATUSES = ["in_progress", "succeeded", "failed", "rolled_back"] as const;
export type MarkerStatus = (typeof MARKER_STATUSES)[number];

// A point in time (endTime null) or a range, shown on every time chart that covers it.
export interface Marker {
  id: string;
  name: string;
  description: string | null;
  type: string | null;
  url: string | null;
  service: string | null;
  startTime: number;
  endTime: number | null;
  metadata: Record<string, unknown> | null;
  // Where it happened, e.g. production or staging.
  environment: string | null;
  // The release or version string the deploy shipped (the row's own `version` is its edit counter).
  release: string | null;
  // owner/repo or a repository URL; with `commit` it makes the commit and compare links.
  repository: string | null;
  commit: string | null;
  // The branch or tag.
  ref: string | null;
  // Who triggered it (a CI actor, a person).
  author: string | null;
  // What created it: ci, cli, api, ui, github-actions, gitlab…
  source: string | null;
  status: MarkerStatus | null;
  tags: string[];
  // User ids: who created it and who changed it last (the creator until someone edits it).
  createdBy: string;
  lastEditedBy: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

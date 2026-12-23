import { z } from "@hono/zod-openapi";
import { SNAPSHOT_KINDS, SNAPSHOT_VISIBILITIES } from "../schemas/snapshots";
import { zExplorerQuery } from "./saved-queries";

export const zSnapshotVisibility = z.enum(SNAPSHOT_VISIBILITIES).openapi("SnapshotVisibility", {
  description: "`public`: anyone with the link. `members`: only people signed in to this Loglane.",
});

export const zSnapshotKind = z.enum(SNAPSHOT_KINDS).openapi("SnapshotKind", {
  description: "`results`: a query's charts, table and Outliers comparison. `trace`: one trace's spans and logs. `request`: one request's events.",
});

const expiresAt = z.number().int().positive().nullable().openapi({ description: "Epoch ms after which the link stops working; null keeps it forever." });
const range = z.object({ from: z.number().int().nonnegative(), to: z.number().int().positive() });

export const zSnapshot = z
  .object({
    id: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    kind: zSnapshotKind,
    visibility: zSnapshotVisibility,
    path: z.string().openapi({ description: "The link's path, `/snapshot/<token>`." }),
    tokenHint: z.string(),
    sizeBytes: z.number(),
    range,
    hasOutliers: z.boolean(),
    createdAt: z.number(),
    createdBy: z.string().nullable(),
    lastEditedBy: z.string().nullable(),
    expiresAt: z.number().nullable(),
    lastViewedAt: z.number().nullable(),
  })
  .openapi("Snapshot");

const zOutlierSelection = z.object({
  from: z.number().int().nonnegative(),
  to: z.number().int().positive(),
  key: z.string().min(1).max(512).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});

const description = z.string().trim().max(5000).nullable().openapi({ description: "Free-form text shown under the title." });
const createCommon = {
  title: z.string().trim().min(1).max(200),
  description: description.optional(),
  visibility: zSnapshotVisibility,
  expiresAt: expiresAt.optional(),
};

export const zCreateResultsSnapshot = z
  .object({
    kind: z.literal("results").optional(),
    ...createCommon,
    query: zExplorerQuery.openapi({ description: "The Explorer query; its calculations are run again over `range` and frozen." }),
    range: range.openapi({ description: "The absolute window the results cover." }),
    outliers: z.object({ selection: zOutlierSelection }).nullable().optional().openapi({ description: "The Outliers comparison open under the chart, frozen with it." }),
  })
  .openapi("CreateResultsSnapshot");

// A trace or a request is read again on the server over `range`, by its id: every event that carries it.
const id = z.string().trim().min(1).max(256);
export const zCreateTraceSnapshot = z
  .object({ kind: z.literal("trace"), ...createCommon, traceId: id, range: range.openapi({ description: "A window that holds the whole trace." }) })
  .openapi("CreateTraceSnapshot");
export const zCreateRequestSnapshot = z
  .object({ kind: z.literal("request"), ...createCommon, requestId: id, range: range.openapi({ description: "A window that holds the whole request." }) })
  .openapi("CreateRequestSnapshot");

export const zCreateSnapshot = z.union([zCreateTraceSnapshot, zCreateRequestSnapshot, zCreateResultsSnapshot]).openapi("CreateSnapshot");

export const zEditSnapshot = z
  .object({ title: z.string().trim().min(1).max(200).optional(), description: description.optional(), visibility: zSnapshotVisibility.optional(), expiresAt: expiresAt.optional() })
  .openapi("EditSnapshot");

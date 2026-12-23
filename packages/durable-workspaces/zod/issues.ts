import { z } from "@hono/zod-openapi";
import { ISSUE_STATUSES } from "../schemas/issues";

export const zIssueStatus = z.enum(ISSUE_STATUSES).openapi("IssueStatus");

export const zIssue = z
  .object({
    id: z.string().openapi({ description: "Derived from the fingerprint. Events of the issue carry it as `$metadata.issueId`." }),
    fingerprint: z.string(),
    dataset: z.string().openapi({ description: "The dataset the issue was first seen in." }),
    service: z.string().nullable(),
    exceptionType: z.string(),
    message: z.string().openapi({ description: "The latest occurrence's message." }),
    culprit: z.string().nullable().openapi({ description: "The top in-app stack frame, without line numbers." }),
    stacktrace: z.string().nullable(),
    lastTraceId: z.string().nullable(),
    lastSpanId: z.string().nullable(),
    firstSeenAt: z.number(),
    lastSeenAt: z.number(),
    count: z.number(),
    status: zIssueStatus,
    resolvedAt: z.number().nullable(),
    regressedAt: z.number().nullable(),
    regressionCount: z.number(),
    version: z.number(),
    createdBy: z.string().nullable().openapi({ description: "Null: ingest opens issues." }),
    lastEditedBy: z.string().nullable().openapi({ description: "Who last changed the status; null until someone does." }),
    updatedAt: z.number(),
  })
  .openapi("Issue");

export const zIssueListQuery = z.object({
  status: zIssueStatus.optional(),
  service: z.string().max(256).optional(),
  dataset: z.string().max(256).optional(),
  q: z.string().max(256).optional().openapi({ description: "Matches the message or the exception type." }),
  sort: z.enum(["last_seen", "count"]).optional().openapi({ description: "Defaults to last_seen." }),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().max(512).optional(),
});

export const zEditIssue = z
  .object({
    version: z.number().int().min(1),
    status: zIssueStatus,
  })
  .openapi("EditIssue");

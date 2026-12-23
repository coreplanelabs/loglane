import { z } from "@hono/zod-openapi";
import { MARKER_STATUSES } from "../models/markers";

const name = z.string().trim().min(1).max(200);
const description = z.string().trim().max(5000).nullable();
const type = z.string().trim().min(1).max(40).nullable().openapi({ description: "For example deployment, release, incident, config or custom." });
const url = z.string().trim().url().max(2000).nullable();
const service = z.string().trim().min(1).max(200).nullable().openapi({ description: "The service the marker is about, if any." });
// Milliseconds since the epoch, or an ISO 8601 string such as a CI step's `date -u +%FT%TZ`.
const time = z
  .union([
    z.number().int().nonnegative(),
    z
      .string()
      .trim()
      .refine((value) => Number.isFinite(Date.parse(value)), "Expected an ISO 8601 date")
      .transform((value) => Date.parse(value)),
  ])
  .openapi({ description: "Milliseconds since the epoch, or an ISO 8601 date." });
const metadata = z.record(z.string(), z.unknown()).nullable();
// The release fields: short strings a CI step knows about a deploy. All optional and clearable with null.
const short = (max: number, description: string) => z.string().trim().min(1).max(max).nullable().openapi({ description });
const environment = short(100, "Where it happened, e.g. production or staging.");
const release = short(200, "The release or version the deploy shipped, e.g. v1.4.2. (`version` is the marker's edit counter.)");
const repository = short(500, "The repository: owner/repo or its URL, e.g. https://github.com/acme/api. With `commit` it makes the commit and compare links.");
const commit = short(100, "The commit SHA that was deployed.");
const ref = short(300, "The branch or tag that was deployed.");
const author = short(200, "Who triggered it, e.g. the CI actor.");
const source = short(60, "What created it, e.g. ci, cli, api, ui, github-actions or gitlab.");
const status = z.enum(MARKER_STATUSES).nullable().openapi({ description: "How the deploy or rollout went: in_progress, succeeded, failed or rolled_back." });
const tags = z
  .array(z.string().trim().min(1).max(60))
  .max(20)
  .nullable()
  .transform((value) => (value ? [...new Set(value)] : value))
  .openapi({ description: "Up to 20 short labels." });
const optionalReleaseFields = {
  environment: environment.optional(),
  release: release.optional(),
  repository: repository.optional(),
  commit: commit.optional(),
  ref: ref.optional(),
  author: author.optional(),
  source: source.optional(),
  status: status.optional(),
  tags: tags.optional(),
};

export const zMarker = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    type: z.string().nullable(),
    url: z.string().nullable(),
    service: z.string().nullable(),
    startTime: z.number(),
    endTime: z.number().nullable().openapi({ description: "Null for a point in time." }),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    environment: z.string().nullable().openapi({ description: "Where it happened, e.g. production or staging." }),
    release: z.string().nullable().openapi({ description: "The release or version the deploy shipped." }),
    repository: z.string().nullable().openapi({ description: "owner/repo or a repository URL." }),
    commit: z.string().nullable().openapi({ description: "The commit SHA that was deployed." }),
    ref: z.string().nullable().openapi({ description: "The branch or tag that was deployed." }),
    author: z.string().nullable().openapi({ description: "Who triggered it." }),
    source: z.string().nullable().openapi({ description: "What created it, e.g. github-actions, cli or ui." }),
    status: z.enum(MARKER_STATUSES).nullable().openapi({ description: "How the deploy or rollout went." }),
    tags: z.array(z.string()),
    createdBy: z.string(),
    lastEditedBy: z.string().nullable(),
    createdAt: z.number(),
    updatedAt: z.number(),
    version: z.number(),
  })
  .openapi("Marker");

export const zCreateMarker = z
  .object({
    name,
    description: description.optional(),
    type: type.optional(),
    url: url.optional(),
    service: service.optional(),
    startTime: time.optional().openapi({ description: "Defaults to now." }),
    endTime: time.nullable().optional().openapi({ description: "Set it for a range; leave it out for a point in time." }),
    metadata: metadata.optional(),
    ...optionalReleaseFields,
  })
  .openapi("CreateMarker");

export const zEditMarker = z
  .object({
    version: z.number().int().min(1),
    name: name.optional(),
    description: description.optional(),
    type: type.optional(),
    url: url.optional(),
    service: service.optional(),
    startTime: time.optional(),
    endTime: time.nullable().optional(),
    metadata: metadata.optional(),
    ...optionalReleaseFields,
  })
  .openapi("EditMarker");

export const zListMarkersQuery = z.object({
  last: z.coerce.number().int().positive().optional().openapi({ description: "The window is the last N milliseconds." }),
  from: z.coerce.number().int().nonnegative().optional(),
  to: z.coerce.number().int().nonnegative().optional(),
  service: z.string().trim().min(1).optional(),
  type: z.string().trim().min(1).optional(),
  environment: z.string().trim().min(1).optional().openapi({ description: "Only markers in this environment." }),
  status: z.enum(MARKER_STATUSES).optional().openapi({ description: "Only markers with this status." }),
  source: z.string().trim().min(1).optional().openapi({ description: "Only markers from this source." }),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});

export const zPreviousMarkerQuery = z.object({
  environment: z
    .enum(["same", "any"])
    .optional()
    .openapi({ description: "`same` (default) looks only at markers in the marker's own environment; `any` ignores the environment." }),
});

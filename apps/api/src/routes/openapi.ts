import { z } from "@hono/zod-openapi";
import { resourceIdRegex } from "@loglane/core";

// Pieces every route group's OpenAPI definitions share.
export const errors = {
  400: { description: "Bad request" },
  401: { description: "Unauthorized" },
  403: { description: "Forbidden: not a member of the workspace, or missing a scope" },
  404: { description: "Not found" },
} as const;

export const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });
export const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } }, required: true } });
export const ok = json(z.object({ ok: z.literal(true) }), "Done");

// Every workspace route names its workspace in the path: /api/v1/<resource>/{workspaceId}/…
export const zWorkspaceId = z
  .string()
  .regex(resourceIdRegex("workspace"))
  .openapi({ param: { name: "workspaceId", in: "path" }, example: "ws_19b0c4e5a1f2h8t2efn8csrhq2k4m7xz" });
export const workspaceParam = z.object({ workspaceId: zWorkspaceId });
export const workspaceAnd = <T extends z.ZodRawShape>(shape: T) => z.object({ workspaceId: zWorkspaceId, ...shape });

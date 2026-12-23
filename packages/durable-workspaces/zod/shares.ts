import { z } from "@hono/zod-openapi";
import { WIDGET_TYPES } from "../schemas/dashboards";
import { zTimeRange } from "./dashboards";

export const zShare = z
  .object({
    id: z.string(),
    dashboardId: z.string(),
    widgetId: z.string().nullable().openapi({ description: "Null for a link to the whole dashboard; otherwise the one widget it embeds." }),
    path: z.string().openapi({ description: "The public link's path, `/share/<token>`." }),
    tokenHint: z.string(),
    createdAt: z.number(),
    createdBy: z.string().nullable(),
    lastEditedBy: z.string().nullable(),
    expiresAt: z.number().nullable(),
    lastViewedAt: z.number().nullable(),
  })
  .openapi("Share");

const expiresAt = z.number().int().positive().nullable().openapi({ description: "Epoch ms after which the link stops working; null never expires." });

export const zCreateShare = z.object({ widgetId: z.string().min(1).max(128).nullable().optional(), expiresAt: expiresAt.optional() }).openapi("CreateShare");

export const zEditShare = z.object({ expiresAt }).openapi("EditShare");

// What a public link reveals: names and layout, never the queries behind the widgets.
export const zPublicShare = z
  .object({
    kind: z.enum(["dashboard", "widget"]),
    name: z.string(),
    description: z.string().nullable(),
    defaultRange: zTimeRange.nullable(),
    widgets: z.array(z.object({ id: z.string(), title: z.string(), type: z.enum(WIDGET_TYPES), width: z.union([z.literal(4), z.literal(6), z.literal(12)]) })),
  })
  .openapi("PublicShare");

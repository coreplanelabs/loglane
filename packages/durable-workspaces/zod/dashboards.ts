import { z } from "@hono/zod-openapi";
import { WIDGET_TYPES } from "../schemas/dashboards";
import { zExplorerQuery } from "./saved-queries";

export const zTimeRange = z
  .union([z.object({ kind: z.literal("relative"), ms: z.number().int().positive() }), z.object({ kind: z.literal("absolute"), from: z.number().int(), to: z.number().int() })])
  .openapi("TimeRange");

export const zWidget = z
  .object({
    id: z.string().optional().openapi({ description: "Absent for a new widget." }),
    title: z.string().trim().min(1).max(120),
    type: z.enum(WIDGET_TYPES),
    width: z.union([z.literal(4), z.literal(6), z.literal(12)]).openapi({ description: "Columns out of 12." }),
    query: zExplorerQuery.openapi({ description: "The widget's own calculation query; its range is replaced by the dashboard's." }),
  })
  .openapi("Widget");

const name = z.string().trim().min(1).max(120);
const description = z.string().trim().max(1000).nullable();

export const zDashboard = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    widgets: z.array(zWidget.required({ id: true })),
    defaultRange: zTimeRange.nullable(),
    createdBy: z.string().nullable(),
    lastEditedBy: z.string().nullable(),
    createdAt: z.number(),
    updatedAt: z.number(),
    version: z.number(),
  })
  .openapi("Dashboard");

export const zCreateDashboard = z
  .object({ name, description: description.optional(), widgets: z.array(zWidget).max(50).optional(), defaultRange: zTimeRange.nullable().optional() })
  .openapi("CreateDashboard");

export const zEditDashboard = z
  .object({
    version: z.number().int().min(1),
    name: name.optional(),
    description: description.optional(),
    widgets: z.array(zWidget).max(50).optional(),
    defaultRange: zTimeRange.nullable().optional(),
  })
  .openapi("EditDashboard");

import { z } from "@hono/zod-openapi";

// The explorer query, as the explorer's URL state holds it. The store normalises it (unknown fields dropped,
// limits applied) with the same sanitiser the explorer uses, so the schema only requires an object.
export const zExplorerQuery = z.record(z.string(), z.unknown()).openapi("ExplorerQuery", {
  description: "An explorer query: view, range, datasets, calculations, filters, filterCombination, groupBys, needle, orderBy, limit, bucketMs.",
});

const name = z.string().trim().min(1).max(120);
const description = z.string().trim().max(1000).nullable();

export const zSavedQuery = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    query: zExplorerQuery,
    createdBy: z.string().nullable(),
    lastEditedBy: z.string().nullable(),
    createdAt: z.number(),
    updatedAt: z.number(),
    version: z.number(),
  })
  .openapi("SavedQuery");

export const zCreateSavedQuery = z.object({ name, description: description.optional(), query: zExplorerQuery }).openapi("CreateSavedQuery");

export const zEditSavedQuery = z
  .object({ version: z.number().int().min(1), name: name.optional(), description: description.optional(), query: zExplorerQuery.optional() })
  .openapi("EditSavedQuery");

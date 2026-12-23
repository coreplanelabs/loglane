import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { Exception } from "@loglane/core";
import { DEBUG_ID, MAX_SOURCE_MAP_BYTES, sourceMapKey, toSourceMap } from "@loglane/core/source-maps";
import { PermissionScopes } from "@loglane/store/permissions";
import { errors, json, workspaceAnd } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// A browser bundle's source maps, which ingest reads to print a stack trace with the original files, lines and names.
// `loglane source-maps upload` sends them. Source code in a map is dropped, so none is ever stored, and nothing serves
// a map back.
const zSourceMap = z
  .object({ version: z.literal(3) })
  .passthrough()
  .openapi("SourceMap", { description: "A version 3 source map" });

export function registerSourceMapsRoutes(app: OpenAPIHono<RouteEnv>, { authorize }: RouteAuth) {
  app.openapi(
    createRoute({
      operationId: "sourceMaps.upload",
      method: "put",
      path: "/api/v1/source-maps/{workspaceId}/{debugId}",
      middleware: [authorize([PermissionScopes.SOURCE_MAPS_WRITE])],
      tags: ["Source maps"],
      summary: "Store the source map of a JavaScript bundle",
      description:
        "`debugId` is the UUID that the bundle and its map share. Uploading the same one again replaces the map. `sourcesContent` is dropped: source code is never stored. `loglane source-maps upload` adds the IDs to a build and sends its maps.",
      security: [{ apiKey: [] }],
      request: {
        params: workspaceAnd({ debugId: z.string().toLowerCase().regex(DEBUG_ID, "must be a UUID") }),
        body: { content: { "application/json": { schema: zSourceMap } }, required: true },
      },
      responses: {
        200: json(z.object({ debugId: z.string(), sources: z.number() }), "Stored"),
        ...errors,
        413: { description: "The map is too large" },
        503: { description: "Source maps are not set up" },
      },
    }),
    async (c) => {
      const bucket = c.env.SOURCE_MAPS;
      if (!bucket) throw new Exception("Source maps are not set up: the api worker has no SOURCE_MAPS bucket. Run `loglane deploy` to add it.", 503);
      const { debugId } = c.req.valid("param");
      const map = toSourceMap(c.req.valid("json"));
      if (!map) throw new Exception("The body is not a version 3 source map.", 400);
      const bytes = new TextEncoder().encode(JSON.stringify(map));
      if (bytes.length > MAX_SOURCE_MAP_BYTES) {
        throw new Exception(`A source map can be ${MAX_SOURCE_MAP_BYTES / 1024 / 1024} MB without its source code. Split the bundle into smaller files.`, 413);
      }
      await bucket.put(sourceMapKey(c.get("workspace").id, debugId), bytes, { httpMetadata: { contentType: "application/json" } });
      const sources = "sections" in map ? map.sections.reduce((sum, section) => sum + section.map.sources.length, 0) : map.sources.length;
      return c.json({ debugId, sources }, 200);
    },
  );
}

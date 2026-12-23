import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { PermissionScopes } from "@loglane/store/permissions";
import { engineDeps } from "../engine/deps";
import { computeServiceMap, DEFAULT_MAP_SPANS, MAX_MAP_SPANS, type ServiceMap } from "../services/map";
import { listMetrics, METRIC_MODES, metricSeries } from "../services/metrics";
import { listServices, serviceBreakdown } from "../services/services";
import { BREAKDOWNS } from "../services/sql";
import { minuteWindow, parseWindow } from "../services/window";
import { zFilters, zTimeframe } from "../telemetry-schemas";
import { trackQuery } from "../query-events";
import { errors as commonErrors, workspaceParam } from "./openapi";
import type { RouteAuth, RouteEnv } from "./types";

// Services, the service map and the metrics explorer: read-only views over one workspace's spans and
// metric points, for UI sessions and API keys alike. Each route names its workspace in the path and
// needs telemetry:read in it.
const errors = {
  ...commonErrors,
  500: { description: "Internal error" },
  503: { description: "Querying is not set up" },
} as const;
const open = z.object({}).passthrough();
const json = (description: string) => ({ description, content: { "application/json": { schema: open } } });
const zWindow = z.object({
  from: z.string().regex(/^\d+$/).optional(),
  to: z.string().regex(/^\d+$/).optional(),
  last: z.string().regex(/^\d+$/).optional(),
});
const zDatasets = z
  .string()
  .max(2000)
  .optional()
  .transform((value) => (value ? value.split(",").filter(Boolean) : undefined));

export const SERVICE_MAP_CACHE_SECONDS = 60;
const CACHE_ORIGIN = "https://service-map.loglane.internal";
// The path names the response shape: bump it when MapNode or MapEdge change, so a deploy never serves the old one.

// The Cache API is there in a deployed worker and absent under tests; on workers.dev it stores nothing.
function edgeCache(): Cache | null {
  return typeof caches !== "undefined" && "default" in caches ? (caches as unknown as { default: Cache }).default : null;
}

export function registerServicesRoutes(app: OpenAPIHono<RouteEnv>, { authorize }: RouteAuth) {
  const read = [authorize([PermissionScopes.TELEMETRY_READ])];

  app.openapi(
    createRoute({
      operationId: "services.list",
      method: "get",
      path: "/api/v1/services/{workspaceId}",
      tags: ["Services"],
      summary: "Every service's request rate, error rate and latency, with per-bucket series",
      description:
        "Statistics are over entry spans (server or consumer kind, or root spans when the kind is inferred). A service with no entry span in the window is measured over all its spans (`basis: all`). Give `service` for one service.",
      security: [{ apiKey: [] }],
      middleware: read,
      request: {
        params: workspaceParam,
        query: zWindow.extend({ service: z.string().min(1).max(256).optional(), bucketMs: z.string().regex(/^\d+$/).optional(), datasets: zDatasets }),
      },
      responses: { 200: json("Services"), ...errors },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const timeframe = parseWindow(query, Date.now());
      const result = await trackQuery(c, "services", { timeframe, datasets: query.datasets }, () =>
        listServices(engineDeps(c.env), c.get("workspace").id, timeframe, {
          service: query.service,
          bucketMs: query.bucketMs ? Number(query.bucketMs) : undefined,
          datasets: query.datasets,
        }),
      );
      return c.json(result as unknown as z.infer<typeof open>, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "services.breakdown",
      method: "get",
      path: "/api/v1/services/{workspaceId}/breakdown",
      tags: ["Services"],
      summary: "One service's endpoints, operations or dependencies",
      description:
        "`endpoints`: entry spans by `$span.method` and `$span.route`. `operations`: all spans by span name. `dependencies`: client and producer spans by target type, target and system.",
      security: [{ apiKey: [] }],
      middleware: read,
      request: {
        params: workspaceParam,
        query: zWindow.extend({ service: z.string().min(1).max(256), by: z.enum(BREAKDOWNS), limit: z.coerce.number().int().min(1).max(200).optional(), datasets: zDatasets }),
      },
      responses: { 200: json("Breakdown"), ...errors },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const timeframe = parseWindow(query, Date.now());
      const result = await trackQuery(c, "service_breakdown", { timeframe, datasets: query.datasets, view: query.by }, () =>
        serviceBreakdown(engineDeps(c.env), c.get("workspace").id, timeframe, query.service, query.by, { limit: query.limit, datasets: query.datasets }),
      );
      return c.json(result as unknown as z.infer<typeof open>, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "services.map",
      method: "get",
      path: "/api/v1/service-map/{workspaceId}",
      tags: ["Services"],
      summary: "The services, databases and external hosts that call each other",
      description: `Built from the newest \`limit\` spans of the window (default ${DEFAULT_MAP_SPANS}, at most ${MAX_MAP_SPANS}), joined on parentSpanId within each trace. The window is rounded to whole minutes and the result cached for ${SERVICE_MAP_CACHE_SECONDS} seconds.`,
      security: [{ apiKey: [] }],
      middleware: read,
      request: { params: workspaceParam, query: zWindow.extend({ limit: z.coerce.number().int().min(100).max(MAX_MAP_SPANS).optional(), datasets: zDatasets }) },
      responses: { 200: json("Service map"), ...errors },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const timeframe = minuteWindow(parseWindow(query, Date.now()));
      const limit = query.limit ?? DEFAULT_MAP_SPANS;
      const workspaceId = c.get("workspace").id;
      // The workspace is part of the key: two workspaces never share a cached map.
      const key = new Request(
        `${CACHE_ORIGIN}/v4/${workspaceId}?from=${timeframe.from}&to=${timeframe.to}&limit=${limit}&datasets=${encodeURIComponent((query.datasets ?? []).join(","))}`,
      );
      const cache = edgeCache();
      const hit = await cache?.match(key);
      if (hit) return c.json((await hit.json()) as z.infer<typeof open>, 200);
      // A cached map is not a query: only a computed one is an event.
      const map: ServiceMap = await trackQuery(c, "service_map", { timeframe, datasets: query.datasets }, () =>
        computeServiceMap(engineDeps(c.env), workspaceId, timeframe, { limit, datasets: query.datasets }),
      );
      if (cache) {
        const stored = new Response(JSON.stringify(map), { headers: { "content-type": "application/json", "cache-control": `max-age=${SERVICE_MAP_CACHE_SECONDS}` } });
        c.executionCtx.waitUntil(cache.put(key, stored));
      }
      return c.json(map as unknown as z.infer<typeof open>, 200);
    },
  );

  app.openapi(
    createRoute({
      operationId: "metrics.list",
      method: "get",
      path: "/api/v1/metrics/{workspaceId}",
      tags: ["Metrics"],
      summary: "The metric names seen in a window, with their inferred OTLP type",
      security: [{ apiKey: [] }],
      middleware: read,
      request: { params: workspaceParam, query: zWindow.extend({ datasets: zDatasets }) },
      responses: { 200: json("Metrics"), ...errors },
    }),
    async (c) => {
      const query = c.req.valid("query");
      const timeframe = parseWindow(query, Date.now());
      return c.json(
        {
          timeframe,
          metrics: await trackQuery(c, "metrics", { timeframe, datasets: query.datasets }, () =>
            listMetrics(engineDeps(c.env), c.get("workspace").id, timeframe, { datasets: query.datasets }),
          ),
        } as unknown as z.infer<typeof open>,
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      operationId: "metrics.series",
      method: "post",
      path: "/api/v1/metrics/{workspaceId}/series",
      tags: ["Metrics"],
      summary: "Rate or increase of a counter, or percentiles of an explicit-bucket histogram",
      description:
        "Worked out in the worker from the newest points of the window (10,000 at most, 4,000 for histograms), series by series: a cumulative counter's restarts count from zero. For avg, sum, min or max of a gauge use the telemetry query API.",
      security: [{ apiKey: [] }],
      middleware: read,
      request: {
        params: workspaceParam,
        body: {
          content: {
            "application/json": {
              schema: z.object({
                metric: z.string().min(1).max(512),
                timeframe: zTimeframe,
                mode: z.enum(METRIC_MODES),
                field: z.string().min(1).max(256).optional(),
                quantiles: z.array(z.number().gt(0).lt(1)).max(5).optional(),
                bucketMs: z.number().int().positive().optional(),
                groupBy: z.object({ value: z.string().min(1).max(256), type: z.enum(["string", "number", "boolean"]) }).optional(),
                filters: zFilters.optional(),
                filterCombination: z.enum(["and", "or"]).optional(),
                datasets: z.array(z.string()).max(50).optional(),
              }),
            },
          },
          required: true,
        },
      },
      responses: { 200: json("Metric series"), ...errors },
    }),
    async (c) => {
      const body = c.req.valid("json");
      const series = await trackQuery(c, "metric_series", { timeframe: body.timeframe, datasets: body.datasets, view: body.mode }, () =>
        metricSeries(engineDeps(c.env), { ...body, workspaceId: c.get("workspace").id }),
      );
      return c.json(series as unknown as z.infer<typeof open>, 200);
    },
  );
}

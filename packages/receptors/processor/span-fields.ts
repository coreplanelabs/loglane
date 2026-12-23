import { truncateUtf8 } from "./fixed-fields";
import type { TelemetryLakeRow } from "./lake";

// The span keys the services views group and filter by ($span.kind, route, method, targetType, target and
// system), worked out from a lake row the way the api's lake SQL works them out (DERIVED_FIELDS in
// apps/api/src/engine/fields.ts), so that Analytics Engine holds the same value the lake computes. Change one
// and change the other.
//
// The SQL reads string attributes only (`attrNames`/`attrValues`), takes the first of a repeated name, and
// COALESCE skips a missing attribute but keeps an empty one; this does the same.
export interface SpanFields {
  kind: string;
  route?: string;
  method?: string;
  targetType?: string;
  target?: string;
  system?: string;
}

const KINDS = new Set(["server", "client", "producer", "consumer", "internal"]);
const CONSUMING = new Set(["process", "receive", "deliver"]);

// Analytics Engine caps a point's blobs at 16 KB, so the attribute-based keys are bounded like the
// fixed name fields. A value past the bound (a route over 512 bytes) matches on its first 512 bytes there.
export const SPAN_FIELD_BYTES = 512;
export const SPAN_SHORT_FIELD_BYTES = 256;

// Where an event says which environment and which version of its service sent it: OpenTelemetry's resource
// attributes first (deployment.environment.name since semconv 1.27, deployment.environment before), then the
// names people give them in JSON logs. The first one present wins, an empty value included.
export const ENVIRONMENT_KEYS = ["deployment.environment.name", "deployment.environment", "environment", "env"] as const;
export const VERSION_KEYS = ["service.version", "version", "app.version", "release"] as const;

export interface ReleaseFields {
  environment?: string;
  version?: string;
}

export function releaseFields(attributes: ReadonlyMap<string, string>): ReleaseFields {
  const first = (keys: readonly string[]) => {
    const key = keys.find((name) => attributes.has(name));
    return key === undefined ? undefined : truncateUtf8(attributes.get(key) as string, SPAN_SHORT_FIELD_BYTES);
  };
  return { environment: first(ENVIRONMENT_KEYS), version: first(VERSION_KEYS) };
}

export function spanFields(row: Pick<TelemetryLakeRow, "attrNames" | "attrValues" | "parentSpanId" | "path" | "method">): SpanFields {
  const attrs = new Map<string, string>();
  row.attrNames.forEach((name, index) => {
    if (!attrs.has(name)) attrs.set(name, row.attrValues[index] as string);
  });
  const attr = (name: string) => attrs.get(name);
  const has = (...names: string[]) => names.some((name) => attrs.has(name));
  const coalesce = (...values: Array<string | undefined>) => values.find((value) => value !== undefined);

  const written = coalesce(attr("kind"), attr("span.kind"));
  const kindText = written === undefined ? undefined : written.toLowerCase().replaceAll("span_kind_", "");
  let kind: string;
  if (kindText !== undefined && KINDS.has(kindText)) kind = kindText;
  else if (!row.parentSpanId) kind = "server";
  else if (has("http.route")) kind = "server";
  else if (has("db.system", "db.system.name")) kind = "client";
  else if (has("messaging.system.name", "messaging.system") && CONSUMING.has((coalesce(attr("messaging.operation.type"), attr("messaging.operation")) ?? "").toLowerCase()))
    kind = "consumer";
  else if (has("messaging.system.name", "messaging.system")) kind = "producer";
  else if (has("url.full", "http.url", "peer.service")) kind = "client";
  else if (has("rpc.system.name", "rpc.system") && has("server.address", "net.peer.name")) kind = "client";
  else kind = "internal";

  const url = coalesce(attr("url.full"), attr("http.url"));
  // split_part(split_part(url, '://', 2), '/', 1), with an empty result read as missing.
  const urlHost = url === undefined ? undefined : ((url.split("://")[1] ?? "").split("/")[0] ?? "") || undefined;
  const httpHost = coalesce(attr("server.address"), attr("http.host"), attr("net.peer.name"), attr("peer.service"), urlHost);

  const database = has("db.system", "db.system.name");
  const queue = has("messaging.system.name", "messaging.system");
  const rpc = has("rpc.system.name", "rpc.system");
  const targetType = database
    ? "database"
    : queue
      ? "queue"
      : rpc
        ? "rpc"
        : has("url.full", "http.url", "server.address", "http.host", "net.peer.name", "peer.service")
          ? "http"
          : undefined;
  const target = database
    ? coalesce(attr("db.namespace"), attr("db.name"), attr("server.address"), attr("db.system.name"), attr("db.system"))
    : queue
      ? coalesce(attr("messaging.destination.name"), attr("messaging.system.name"), attr("messaging.system"))
      : rpc
        ? coalesce(attr("rpc.service"), attr("server.address"), attr("rpc.system.name"), attr("rpc.system"))
        : httpHost;

  const bound = (value: string | undefined, bytes: number) => (value === undefined ? undefined : truncateUtf8(value, bytes));
  return {
    kind,
    route: bound(coalesce(attr("http.route"), attr("url.path"), attr("http.target"), row.path), SPAN_FIELD_BYTES),
    method: bound(coalesce(attr("http.request.method"), attr("http.method"), row.method), SPAN_SHORT_FIELD_BYTES),
    targetType,
    target: bound(target, SPAN_FIELD_BYTES),
    system: bound(
      coalesce(
        attr("db.system.name"),
        attr("db.system"),
        attr("messaging.system.name"),
        attr("messaging.system"),
        attr("gen_ai.provider.name"),
        attr("gen_ai.system"),
        attr("rpc.system.name"),
        attr("rpc.system"),
      ),
      SPAN_SHORT_FIELD_BYTES,
    ),
  };
}

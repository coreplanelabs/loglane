import type { IngestDataset } from "../models";
import * as logger from "@loglane/core/logger";

// IMPORTANT NOTE: The order in these arrays is important
const commonOtelKeys: string[] = [
  // mysql, dynamo db, postgresql, durable objects
  "db.system",
  "db.operation",
  "db.name",

  // all
  "name",

  // Workers
  "faas.trigger",
  "queue.operation",
  "do.namespace",
  "faas.cron",
  "operation",

  // Mongo DB
  "db.mongodb.collection",

  // prisma
  "db.type",
  "method",
  "model",

  // remix
  "code.function",
  "match.route.id",
];

const nextjsOtelKeys = [
  // next.js
  "next.span_type",
  "name",
  "next.route",
];

const otelHttpKeys = [
  // Hono
  "hono.request.method",
  "hono.request.path",

  // trpc
  "path",

  // next.js
  "next.route",

  // workers
  "url.path",

  // http
  "http.route",
  "http.target",
];

const otelAwsKeys = [
  "aws.service.api",
  "aws.operation",
  // sns, sqs, eventbridge, etc
  "messaging.destination",

  // kinesis
  "request.commandInput.StreamName",

  // s3
  "request.commandInput.Bucket",

  // dbs
  "db.name",
];

const commonXRayKeys: string[] = ["http.request.method", "name", "aws.operation", "aws.table_name", "aws.bucket_name", "aws.topic_arn"];

const allHttpKeys = [...otelHttpKeys, ...nextjsOtelKeys];
const allCommonOtelKeys = [...commonOtelKeys, ...otelHttpKeys];

export function getTransactionMetadata(data: { source: { [a: string]: string | number | boolean }; dataset: IngestDataset; type?: string; entrypoint: string; service?: string }): {
  _transactionName?: string;
  _transactionJSON?: string;
} {
  try {
    const { dataset, type, source, service, entrypoint } = data;

    // REPORT Lines from Lambda and Vercel
    if (type === "REPORT") {
      if (dataset.slug.includes("vercel") && service) return { _transactionName: service, _transactionJSON: JSON.stringify({ "$loglane.service": service }) };
      return { _transactionName: entrypoint, _transactionJSON: JSON.stringify({ "$loglane.entrypoint": entrypoint }) };
    }

    // Cloudflare
    if ((type === "cf-worker" || type === "cf-worker-event") && source.duration) {
      return { _transactionName: service, _transactionJSON: JSON.stringify({ "$loglane.service": service }) };
    }

    if (source["faas.trigger"]) {
      const provider = source["cloud.provider"];
      const name = source["faas.name"];
      if (provider === "aws") {
        return {
          _transactionName: String(name || ""),
          _transactionJSON: JSON.stringify({ "faas.name": name }),
        };
      }
      if (provider === "cloudflare") {
        const url = source["url.full"];
        if (url) {
          // A log carries the request's attributes but no span name: its method names the request the same way.
          const request = source.name || source["http.request.method"];
          return {
            _transactionName: [request, cleanUrl(String(url))].filter(Boolean).join(" "),
            _transactionJSON: JSON.stringify({ "faas.name": name, "url.full": url }),
          };
        }
        const queue = source["queue.name"];
        if (queue) {
          return {
            _transactionName: source.name as string,
            _transactionJSON: JSON.stringify({ name: source.name }),
          };
        }

        // TODO how about the other cloudflare triggers ? I don't have test data
        return {
          _transactionName: source.name as string,
          _transactionJSON: JSON.stringify({ name: source.name }),
        };
      }
    }

    const dict = getTracingDict(source, dataset.slug, entrypoint, type);

    if (!dict.length) return {};

    const result = Object.entries(source)
      .filter((arr) => {
        const [key, value] = arr;
        if (typeof value !== "string") return false;
        if (dict.includes(key)) return true;
        return false;
      })
      .map((arr) => {
        const [key, value] = arr as [string, string];
        let clean = value;
        if (allHttpKeys.includes(key) && key !== "name") {
          clean = cleanUrl(value);
        }

        if (key === "name" && ["next.js"].includes(source["scope.name"] as string)) {
          clean = cleanUrl(value);
        }

        return [key, clean];
      });

    if (result.length === 0) {
      const faasName = source["faas.name"] as string;
      if (faasName) {
        result.push(["faas.name", faasName]);
      }
    }

    const indexMap = new Map<string, number>(dict.map((element, index) => [element, index]));
    result.sort((a, b) => (indexMap.get(a[0]) as number) - (indexMap.get(b[0]) as number));

    const transactionJSON = Object.fromEntries(result);
    // A value already spelled out by an earlier one is left out: a span named "POST /api/checkout" with
    // http.route "/api/checkout" is "POST /api/checkout", not "POST /api/checkout /api/checkout".
    const parts: string[] = [];
    for (const value of Object.values(transactionJSON) as string[]) {
      if (!parts.some((part) => part === value || part.split(" ").includes(value))) parts.push(value);
    }
    const transactionName = parts.join(" ");

    return { _transactionName: transactionName, _transactionJSON: JSON.stringify(transactionJSON) };
  } catch (error) {
    logger.error("Catastrophic error computing the transactionName", { error, data });
    return {};
  }
}

function getTracingDict(source: Record<string, unknown>, dataset: string, _entrypoint: string, type?: string): string[] {
  if (type !== "span") {
    return [];
  }

  if (dataset === "x-ray") {
    const name = String(source.name || "");
    if (_entrypoint === "Inferred") return [];
    if (name.includes("Attempt #")) return [];
    if (["Dwell Time", "Invocation", "Overhead", "Initialization"].includes(name)) return [];

    return commonXRayKeys;
  }

  // aws services
  if (source["aws.service.api"]) {
    return otelAwsKeys;
  }

  //next.js
  if (source["scope.name"] === "next.js") {
    return nextjsOtelKeys;
  }

  return allCommonOtelKeys;
}

function cleanUrl(url: string) {
  return url.split("?")[0];
}

import { opentelemetry } from "../generated/compiled";
import IResourceLogs = opentelemetry.proto.logs.v1.IResourceLogs;
import ILogRecord = opentelemetry.proto.logs.v1.ILogRecord;
import type { IngestDataset } from "@loglane/telemetry/models";
import { type Entry, getTransactionMetadata, obfuscateBlockedField } from "@loglane/telemetry";
import { findMessageField } from "@loglane/telemetry/operations/entry";
import { exceedsSize, sortableId } from "@loglane/core";
import { flatten } from "flat";
import { attributeOtel } from "./attribution";
import { anyValueToPlain, attributesToObject, mergeAttributes, parseId, type Rejected, scopeAttributes, unixNanoToMs } from "./shared";

const LOG_TYPE = "log";

export async function logRecordsToEntries(dataset: IngestDataset, resourceLogs?: IResourceLogs[] | null, rejected: Rejected = { count: 0 }): Promise<Entry[]> {
  if (!resourceLogs) return [];
  const entries: Entry[] = [];
  for (const resource of resourceLogs) {
    if (!resource.scopeLogs) continue;
    for (const scope of resource.scopeLogs) {
      if (!scope.logRecords) continue;
      const inherited = mergeAttributes(scopeAttributes(scope.scope), resource.resource?.attributes);
      for (const record of scope.logRecords) {
        if (typeof record !== "object" || exceedsSize(record)) {
          rejected.count++;
          continue;
        }
        const entry = logRecordToEntry(record, inherited, dataset);
        if (entry) entries.push(entry);
      }
    }
  }
  return entries;
}

function logRecordToEntry(record: ILogRecord, inherited: ReturnType<typeof mergeAttributes>, dataset: IngestDataset): Entry | undefined {
  const attributes = attributesToObject(mergeAttributes(inherited, record.attributes));
  const body = anyValueToPlain(record.body);
  if (body === undefined && !record.attributes?.length) return undefined;
  const timestamp = unixNanoToMs(record.timeUnixNano) || unixNanoToMs(record.observedTimeUnixNano) || Date.now();
  const level = severityLevel(record);
  const traceId = parseId(record.traceId);
  const spanId = parseId(record.spanId);

  const source = obfuscateBlockedField(
    flatten({
      ...attributes,
      ...(typeof body === "object" ? { body } : body !== undefined ? { message: String(body) } : {}),
      ...(record.severityText ? { severityText: record.severityText } : {}),
      ...(record.eventName ? { eventName: record.eventName } : {}),
      ...(traceId ? { traceId } : {}),
      ...(spanId ? { spanId } : {}),
    }) as { [k: string]: string | number | boolean },
    dataset.settings?.scrub !== false,
  );

  const attribution = attributeOtel(attributes);
  const message =
    findMessageField(source)?.value ?? (body && typeof body === "object" && !Array.isArray(body) ? findMessageField(body)?.value : typeof body === "string" ? body : undefined);
  const exception = [source["exception.message"], source["exception.type"]].find((value) => typeof value === "string" && value) as string | undefined;
  const error = exception ?? (level === "error" || level === "fatal" ? message || `${level} log` : undefined);
  const entrypoint = attribution.entrypoint || record.eventName || attribution.service || "";
  const { _transactionName, _transactionJSON } = getTransactionMetadata({ source, dataset, entrypoint, type: LOG_TYPE, service: attribution.service });

  return {
    _dataset: dataset.slug,
    _entrypoint: entrypoint,
    _timestamp: timestamp,
    _source: source,
    _insertId: sortableId("ascending", timestamp),
    _traceId: traceId,
    _spanId: spanId,
    _requestId: attribution.requestId,
    _service: attribution.service,
    _provider: attribution.provider,
    _account: attribution.account,
    _region: attribution.region,
    _type: LOG_TYPE,
    _logLevel: level,
    _error: error,
    _message: message,
    _transactionName,
    _transactionJSON,
  };
}

// OTLP severity numbers come in blocks of four per level (1-4 TRACE ... 21-24 FATAL); the protobuf
// decoder's toJSON hands back the enum name instead, so both spellings are read.
const SEVERITY_LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const;

export function severityLevel(record: Pick<ILogRecord, "severityNumber" | "severityText">): string {
  const fromText = SEVERITY_TEXT_ALIASES[record.severityText?.trim().toLowerCase() ?? ""];
  if (fromText) return fromText;
  const raw = record.severityNumber as unknown;
  const number = typeof raw === "number" ? raw : typeof raw === "string" ? severityNumberFromName(raw) : undefined;
  if (!number || number < 1 || number > 24) return "info";
  return SEVERITY_LEVELS[Math.floor((number - 1) / 4)] ?? "info";
}

const SEVERITY_TEXT_ALIASES: Record<string, (typeof SEVERITY_LEVELS)[number]> = {
  trace: "trace",
  verbose: "trace",
  debug: "debug",
  info: "info",
  information: "info",
  informational: "info",
  notice: "info",
  warn: "warn",
  warning: "warn",
  error: "error",
  err: "error",
  fatal: "fatal",
  critical: "fatal",
  crit: "fatal",
  alert: "fatal",
  emergency: "fatal",
  panic: "fatal",
};

function severityNumberFromName(name: string): number | undefined {
  const asNumber = Number(name);
  if (Number.isFinite(asNumber)) return asNumber;
  const match = /^SEVERITY_NUMBER_([A-Z]+?)(\d?)$/.exec(name);
  if (!match) return undefined;
  const index = SEVERITY_LEVELS.indexOf(match[1]?.toLowerCase() as (typeof SEVERITY_LEVELS)[number]);
  if (index < 0) return undefined;
  return index * 4 + 1 + (match[2] ? Number(match[2]) - 1 : 0);
}

import { flatten } from "flat";
import type { HeadersMetadata, HTTPIngestData } from "../../models";
import type { IngestDataset } from "@loglane/telemetry/models";
import type { Entry } from "@loglane/telemetry/models";
import {
  escapeSpecialCharacters,
  findMessageField,
  findTimestampField,
  getErrorMetadata,
  getOverrides,
  getTracingMetadata,
  getTransactionMetadata,
  obfuscateBlockedField,
} from "@loglane/telemetry/operations";
import { sortableId } from "@loglane/core";
import { processVectorLogs, type VectorIngestData } from "./vector";
import { type FluentLogsIngestData, processFluent } from "./fluent";

export interface BasicHttpIngestData {
  service?: string;
  entrypoint?: string;
  events: BasicHttpEvent[];
  source: "http";
  headers?: HeadersMetadata;
}

export interface BasicHttpEvent {
  entrypoint?: string;
  service?: string;
  eventTime?: string;
  eventSource?: string;
  library?: string;
  name?: string;
}

export async function processHttp([httpSource, ...httpSubSource]: string[], data: HTTPIngestData, dataset: IngestDataset): Promise<Entry[]> {
  switch (httpSource) {
    case "vector":
      return processVectorLogs(data as VectorIngestData, dataset);
    case "fluentd":
    case "fluent":
    case "fluentbit":
      return processFluent(httpSubSource, data as FluentLogsIngestData, dataset);
    default:
      return processHttpEvents(data as BasicHttpIngestData, dataset);
  }
}

export function eventObject(event: unknown): BasicHttpEvent & Record<string, unknown> {
  if (event && typeof event === "object" && !Array.isArray(event)) return event as BasicHttpEvent & Record<string, unknown>;
  if (typeof event === "string") return { message: event };
  return { message: JSON.stringify(event) };
}

export async function processHttpEvents(data: BasicHttpIngestData, dataset: IngestDataset): Promise<Entry[]> {
  const { events, service, entrypoint } = data;

  const entries: Entry[] = [];
  for (const raw of events) {
    const e = eventObject(raw);
    const sanitisedEvent: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(flatten(e) as { [key: string]: unknown })) {
      sanitisedEvent[key] = typeof value === "string" ? escapeSpecialCharacters(value) : (value as string | number | boolean);
    }

    const source = obfuscateBlockedField(sanitisedEvent, dataset.settings?.scrub !== false);
    const timestamp = findTimestampField(source) || Date.now();
    const insertId = sortableId("ascending", timestamp);
    const ep = entrypoint;

    const { _logLevel, _error } = getErrorMetadata(source);
    const { _entrypoint, _service } = getOverrides(source);

    const _ep = ep || _entrypoint || "";
    const _s = service || _service;
    const type = getType(e);
    const { _transactionName, _transactionJSON } = getTransactionMetadata({
      source,
      dataset: dataset,
      entrypoint: _ep,
      service: _s,
      type,
    });

    const msg = findMessageField(source);

    const entry = {
      _dataset: dataset.slug,
      _entrypoint: _ep,
      _service: _s,
      _timestamp: timestamp,
      _source: source,
      _insertId: insertId,
      ...getTracingMetadata(source),
      _message: msg?.value,
      _messageField: msg?.field,
      _error,
      _transactionName,
      _transactionJSON,
      _type: type,
      _logLevel,
    };
    augmentWithRumData(entry, data.headers);
    entries.push(entry);
  }
  return entries;
}

function getType(e: BasicHttpEvent) {
  if (typeof e.library === "string" && e.library.includes("@loglane/react-rum")) {
    return e.name as string;
  }
  return "http";
}

// Augment the entry with RUM data if headers passed
export function augmentWithRumData(e: Entry, passedHeaders: HeadersMetadata | undefined) {
  if (!passedHeaders) return;
  // surfaced data
  e["rum.data"] = e["rum.data"] || ({} as Record<string, unknown>);
  e["rum.data"].browser = e["rum.data"]?.browserName;
  e["rum.data"].os = passedHeaders.os || e["rum.data"].os;
  e["rum.requestId"] = e["rum.pageLoadId"];

  // data extracted from headers
  e["rum.data"].device = passedHeaders.deviceType;
  e["rum.data"].city = passedHeaders.city;
  e["rum.data"].country = passedHeaders.country;
  e["rum.library"] = passedHeaders.library;
}

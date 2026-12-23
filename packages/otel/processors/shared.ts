import { Buffer } from "node:buffer";
import { type Entry, escapeSpecialCharacters } from "@loglane/telemetry";
import { opentelemetry } from "../generated/compiled";
import IKeyValue = opentelemetry.proto.common.v1.IKeyValue;
import IAnyValue = opentelemetry.proto.common.v1.IAnyValue;
import IInstrumentationScope = opentelemetry.proto.common.v1.IInstrumentationScope;
import Long from "long";
import * as logger from "@loglane/core/logger";

export type AttributesAsObject = Record<string, PlainValue>;

// What a payload held that could not be kept, for the partial success the exporter is answered with.
export interface Rejected {
  count: number;
}

// Lists and maps are kept as they are; the caller flattens them with the rest of the event, as it does for a
// log's body: `args: ["a", "b"]` becomes `args.0` and `args.1`.
export function attributesToObject(attributes?: IKeyValue[] | null): AttributesAsObject {
  if (!attributes) return {};
  const out: AttributesAsObject = {};
  for (const { key, value } of attributes) {
    const plain = anyValueToPlain(value);
    if (key && plain !== undefined) out[key] = escapeStrings(plain);
  }
  return out;
}

function escapeStrings(value: PlainValue): PlainValue {
  if (typeof value === "string") return escapeSpecialCharacters(value);
  if (Array.isArray(value)) return value.map(escapeStrings);
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, escapeStrings(entry)]));
  return value;
}

export function parseIAnyValueToString(attribute?: IAnyValue | null): string {
  if (!attribute) return "";
  if (attribute.stringValue) return attribute.stringValue;
  if (attribute.intValue) return attribute.intValue.toString();
  if (attribute.doubleValue) return attribute.doubleValue.toString();
  if (attribute.boolValue) return attribute.boolValue.toString();
  return "";
}

export function hasAccountAndRegion(e: Entry) {
  return e._account && e._region;
}

export function parseId(id?: Uint8Array | { [k: string]: number } | string | null) {
  if (!id) return;
  try {
    if (typeof id === "string") {
      if (id.endsWith("=")) {
        return Buffer.from(id, "base64").toString("hex");
      }
      return id;
    }
    if (id instanceof Uint8Array) {
      return Buffer.from(id).toString("hex");
    }
    return Buffer.from(Object.values(id)).toString();
  } catch (e) {
    logger.error("Failed to parse id", { id, type: typeof id, constructorName: id.constructor.name }, e);
    return;
  }
}

export type UnixNano = number | string | Long | { low: number; high: number } | null | undefined;

// OTLP carries nanosecond timestamps as uint64: a number from JSON, a decimal string from the
// OTLP/JSON encoding, or a Long (or its {low, high} JSON shape) from the protobuf decoder.
// Nanosecond epochs pass 2^53, so a float loses the last microseconds; BigInt keeps them exact.
export function unixNanoToBigInt(value: UnixNano): bigint | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? BigInt(Math.trunc(value)) : undefined;
  if (typeof value === "string") {
    if (/^\d+$/.test(value)) return BigInt(value);
    const parsed = Number(value);
    return Number.isFinite(parsed) ? BigInt(Math.trunc(parsed)) : undefined;
  }
  const long = Long.isLong(value) ? value : new Long(value.low, value.high, true);
  return BigInt(long.toString());
}

export function unixNanoToMs(value: UnixNano): number | undefined {
  const nanos = unixNanoToBigInt(value);
  return nanos === undefined ? undefined : Number(nanos / 1_000_000n);
}

export function scopeAttributes(scope?: IInstrumentationScope | null): IKeyValue[] {
  if (!scope) return [];
  return Object.entries(scope)
    .filter(([, value]) => (typeof value === "string" && value !== "") || typeof value === "number" || typeof value === "boolean")
    .map(([key, value]) => ({ key: `scope.${key}`, value: { stringValue: String(value) } }));
}

export function mergeAttributes(...groups: Array<IKeyValue[] | null | undefined>): IKeyValue[] {
  return groups.flatMap((group) => group ?? []);
}

export type PlainValue = string | number | boolean | PlainValue[] | { [k: string]: PlainValue };

export function anyValueToPlain(value?: IAnyValue | null): PlainValue | undefined {
  if (!value) return undefined;
  if (typeof value.stringValue === "string") return value.stringValue;
  if (value.intValue !== undefined && value.intValue !== null) return Number(value.intValue);
  if (value.doubleValue !== undefined && value.doubleValue !== null) return Number(value.doubleValue);
  if (typeof value.boolValue === "boolean") return value.boolValue;
  if (value.arrayValue?.values) return value.arrayValue.values.map((v) => anyValueToPlain(v)).filter((v): v is PlainValue => v !== undefined);
  if (value.kvlistValue?.values) {
    const out: { [k: string]: PlainValue } = {};
    for (const kv of value.kvlistValue.values) {
      const plain = anyValueToPlain(kv.value);
      if (kv.key && plain !== undefined) out[kv.key] = plain;
    }
    return out;
  }
  // The protobuf decoder's JSON form and OTLP/JSON both carry bytes as base64 text already.
  if (typeof value.bytesValue === "string") return value.bytesValue;
  if (value.bytesValue) return Buffer.from(value.bytesValue).toString("base64");
  return undefined;
}

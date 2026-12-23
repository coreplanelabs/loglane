import type { OtelKind } from "@loglane/otel/processors";

export type OtlpEncoding = "protobuf" | "json";

const PROTOBUF = "application/x-protobuf";
const JSON_TYPE = "application/json";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
};

const GRPC_CODES: Record<number, number> = {
  400: 3,
  401: 16,
  403: 7,
  404: 5,
  405: 12,
  413: 8,
  415: 3,
  429: 8,
  500: 13,
  502: 14,
  503: 14,
  504: 14,
};

export function otlpEncoding(request: Request): OtlpEncoding {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  return contentType.startsWith(PROTOBUF) ? "protobuf" : "json";
}

function contentType(encoding: OtlpEncoding): string {
  return encoding === "protobuf" ? PROTOBUF : JSON_TYPE;
}

export const REJECTED_FIELDS = { traces: "rejectedSpans", metrics: "rejectedDataPoints", logs: "rejectedLogRecords" } as const satisfies Record<OtelKind, string>;
export const REJECTED_REASON = "Not stored: larger than 64 KB, malformed, or with a timestamp more than 2 days from now.";

// OTLP reports what was left out of an accepted export as a partial success, which exporters log and do not
// retry. The three response messages have the same shape: partial_success = 1 { rejected = 1; error_message = 2 }.
export function otlpSuccess(encoding: OtlpEncoding, kind: OtelKind, rejected = 0): Response {
  let body: Uint8Array<ArrayBuffer> | string = encoding === "protobuf" ? new Uint8Array(0) : "{}";
  if (rejected > 0) {
    if (encoding === "protobuf") {
      const partial = encodeStatus(rejected, REJECTED_REASON);
      body = new Uint8Array([0x0a, ...varint(partial.length), ...partial]);
    } else body = JSON.stringify({ partialSuccess: { [REJECTED_FIELDS[kind]]: String(rejected), errorMessage: REJECTED_REASON } });
  }
  return new Response(body, { status: 200, headers: { ...corsHeaders, "Content-Type": contentType(encoding) } });
}

function varint(value: number): number[] {
  const bytes: number[] = [];
  let rest = value >>> 0;
  while (rest > 0x7f) {
    bytes.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  bytes.push(rest);
  return bytes;
}

export function encodeStatus(code: number, message: string): Uint8Array {
  const text = new TextEncoder().encode(message);
  return new Uint8Array([0x08, ...varint(code), 0x12, ...varint(text.length), ...text]);
}

export function otlpFailure(encoding: OtlpEncoding, status: number, message: string): Response {
  const code = GRPC_CODES[status] ?? 2;
  const body = encoding === "protobuf" ? encodeStatus(code, message) : JSON.stringify({ code, message });
  return new Response(body, { status, headers: { ...corsHeaders, "Content-Type": contentType(encoding) } });
}

function messageOf(text: string): string {
  try {
    const parsed = JSON.parse(text) as { message?: unknown };
    return typeof parsed.message === "string" ? parsed.message : text;
  } catch (_) {
    return text;
  }
}

export async function toOtlpFailure(encoding: OtlpEncoding, response: Response): Promise<Response> {
  const failure = otlpFailure(encoding, response.status, messageOf(await response.text()));
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) failure.headers.set("Retry-After", retryAfter);
  return failure;
}

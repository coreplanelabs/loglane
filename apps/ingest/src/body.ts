import { brotliDecompressSync } from "node:zlib";
import { decompressSync } from "fflate";

// A few KB of brotli can hold gigabytes, and a worker has 128 MB.
const MAX_BROTLI_BYTES = 50 * 1024 * 1024;

export type BodyBytes = { bytes: Uint8Array; err: null } | { bytes: null; err: { status: number; message: string } };

// The request's body, decompressed as its Content-Encoding says: gzip (Vector, Fluent Bit and the OTLP
// exporters can all send it), deflate, or brotli (the Sentry SDK for Python).
export async function readBody(request: Request): Promise<BodyBytes> {
  const encoding = request.headers.get("content-encoding")?.trim().toLowerCase() || "identity";
  const raw = new Uint8Array(await request.arrayBuffer());
  switch (encoding) {
    case "identity":
      return { bytes: raw, err: null };
    case "gzip":
    case "x-gzip":
    case "deflate":
      try {
        return { bytes: decompressSync(raw), err: null };
      } catch {
        return { bytes: null, err: { status: 400, message: `Bad Request. The body is not valid ${encoding} data.` } };
      }
    case "br":
      try {
        return { bytes: brotliDecompressSync(raw, { maxOutputLength: MAX_BROTLI_BYTES }), err: null };
      } catch {
        return { bytes: null, err: { status: 400, message: "Bad Request. The body is not valid br data." } };
      }
    default:
      return { bytes: null, err: { status: 415, message: `Content-Encoding ${encoding} is not supported. Send gzip, deflate, br or no encoding.` } };
  }
}

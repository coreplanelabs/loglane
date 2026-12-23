import { decompressSync } from "fflate";

export type BodyBytes = { bytes: Uint8Array; err: null } | { bytes: null; err: { status: number; message: string } };

// The request's body, decompressed as its Content-Encoding says: gzip (Vector, Fluent Bit and the OTLP
// exporters can all send it) or deflate.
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
    default:
      return { bytes: null, err: { status: 415, message: `Content-Encoding ${encoding} is not supported. Send gzip, deflate or no encoding.` } };
  }
}

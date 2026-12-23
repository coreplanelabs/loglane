export type ErrorStatus = 400 | 401 | 403 | 404 | 405 | 409 | 413 | 415 | 422 | 429 | 500 | 502 | 503;

export class Exception<T extends ErrorStatus = ErrorStatus> extends Error {
  readonly statusCode: T;
  readonly metadata: Record<string, unknown> | undefined;
  readonly detail: string;
  constructor(message: string, status: T, metadata?: Record<string, unknown>) {
    super(`[${status}] ${message}`);
    this.statusCode = status;
    this.metadata = metadata;
    this.detail = message;
  }
}

// Workers RPC keeps only an error's message across a Durable Object call, so an Exception thrown inside an
// object would reach the caller as a plain 500. The object encodes it into the message and the caller's
// stub decodes it back into the same Exception.
const RPC_EXCEPTION_PREFIX = "loglane-exception:";

export function toRpcError(error: unknown): unknown {
  if (!(error instanceof Exception)) return error;
  return new Error(`${RPC_EXCEPTION_PREFIX}${JSON.stringify({ status: error.statusCode, detail: error.detail, metadata: error.metadata })}`);
}

export function fromRpcError(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  const at = error.message.indexOf(RPC_EXCEPTION_PREFIX);
  if (at === -1) return error;
  try {
    const { status, detail, metadata } = JSON.parse(error.message.slice(at + RPC_EXCEPTION_PREFIX.length)) as {
      status: ErrorStatus;
      detail: string;
      metadata?: Record<string, unknown>;
    };
    return new Exception(detail, status, metadata);
  } catch {
    return error;
  }
}

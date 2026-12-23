// Exit codes scripts and agents can branch on.
export enum ExitCode {
  SUCCESS = 0,
  GENERAL = 1,
  USAGE = 2,
  AUTH = 3,
  QUOTA = 4,
  TIMEOUT = 5,
  NETWORK = 6,
  PENDING = 7,
}

export class CLIError extends Error {
  readonly exitCode: ExitCode;
  readonly hint?: string;

  constructor(message: string, exitCode: ExitCode = ExitCode.GENERAL, hint?: string) {
    super(message);
    this.name = "CLIError";
    this.exitCode = exitCode;
    this.hint = hint;
  }

  toJSON(): { error: { code: number; message: string; hint?: string; status?: number; data?: unknown } } {
    return { error: { code: this.exitCode, message: this.message, ...(this.hint ? { hint: this.hint } : {}) } };
  }
}

export class ApiError extends CLIError {
  readonly status: number;
  readonly code?: string;
  readonly data?: unknown;

  constructor(status: number, message: string, exitCode: ExitCode, hint?: string, code?: string, data?: unknown) {
    super(message, exitCode, hint);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }

  override toJSON() {
    const base = super.toJSON();
    return { error: { ...base.error, status: this.status, ...(this.data !== undefined ? { data: this.data } : {}) } };
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// The API answers errors as `{ message, data }` (data.code names the case), zod failures as `{ message, issues }`,
// and auth failures as `{ message, reason }`.
export function errorCode(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  if (isRecord(body.data) && typeof body.data.code === "string") return body.data.code;
  if (typeof body.code === "string") return body.code;
  if (typeof body.error === "string") return body.error;
  if (typeof body.reason === "string") return body.reason;
  return undefined;
}

function issuesText(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.issues)) return "";
  const lines = body.issues.slice(0, 5).map((issue) => {
    if (!isRecord(issue)) return String(issue);
    const path = Array.isArray(issue.path) ? issue.path.join(".") : "";
    return `${path ? `${path}: ` : ""}${String(issue.message ?? "invalid")}`;
  });
  return lines.length ? `\n  ${lines.join("\n  ")}` : "";
}

export function mapApiError(status: number, body: unknown): ApiError {
  const serverMessage = isRecord(body) && typeof body.message === "string" ? body.message : undefined;
  const code = errorCode(body);
  const data = isRecord(body) ? body.data : undefined;
  const make = (fallback: string, exitCode: ExitCode, hint?: string) => new ApiError(status, `${serverMessage ?? fallback}${issuesText(body)}`, exitCode, hint, code, data);

  if (status === 400 || status === 422) return make("Bad request", ExitCode.USAGE);
  if (status === 401) return make("Unauthorized", ExitCode.AUTH, "Run `loglane login`, or set LOGLANE_API_KEY");
  if (status === 403) return make("Forbidden", ExitCode.AUTH, "This API key is not allowed to do that. Do it in the web app instead.");
  if (status === 404) return make("Not found", ExitCode.GENERAL);
  if (status === 409) {
    if (code === "version_conflict") return make("Conflict", ExitCode.GENERAL, "It changed since it was read. Run the command again.");
    return make("Conflict", ExitCode.GENERAL);
  }
  if (status === 429) return make("Rate limited", ExitCode.QUOTA, "Wait a moment and retry");
  if (status >= 500) return make("Server error", ExitCode.GENERAL, "Try again later");
  return make(`The request did not succeed (${status})`, ExitCode.GENERAL);
}

// Network and runtime failures become CLIErrors so the handler renders every failure the same way.
export function toCLIError(error: unknown): CLIError {
  if (error instanceof CLIError) return error;
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    if (error.name === "TimeoutError" || error.name === "AbortError") return new CLIError("Request timed out", ExitCode.TIMEOUT, "Raise --timeout");
    if (code === "ECONNREFUSED" || code === "ConnectionRefused") return new CLIError("Connection refused", ExitCode.NETWORK, "Check --url and that the server is running");
    if (code === "ENOTFOUND") return new CLIError(`Could not resolve the host: ${error.message}`, ExitCode.NETWORK, "Check --url and your network");
    if (code === "ENOENT") return new CLIError(error.message, ExitCode.GENERAL);
    if (error instanceof TypeError && /fetch|connect|network|socket/i.test(error.message))
      return new CLIError(`Network error: ${error.message}`, ExitCode.NETWORK, "Check --url and your network");
    return new CLIError(error.message, ExitCode.GENERAL);
  }
  return new CLIError(String(error), ExitCode.GENERAL);
}

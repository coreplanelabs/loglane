import { CLIError, ExitCode, mapApiError } from "./errors";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type QueryValue = string | number | boolean | undefined | null;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface RequestSpec {
  method?: HttpMethod;
  /** A path on the web app origin, e.g. `/api/v1/queries`, or an absolute URL. */
  path: string;
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** Send without the API key (device login, health). */
  noAuth?: boolean;
  headers?: Record<string, string>;
}

export interface ClientOptions {
  url: string;
  apiKey?: string;
  fetch: FetchLike;
  timeoutMs?: number;
  userAgent?: string;
  log?: (line: string) => void;
}

export interface RawResponse {
  status: number;
  ok: boolean;
  body: unknown;
}

export function buildUrl(base: string, path: string, query?: Record<string, QueryValue>): string {
  const url = /^https?:\/\//.test(path) ? path : `${base.replace(/\/+$/, "")}${path.startsWith("/") ? "" : "/"}${path}`;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === "") continue;
    params.append(key, String(value));
  }
  const search = params.toString();
  return search ? `${url}${url.includes("?") ? "&" : "?"}${search}` : url;
}

export function buildRequest(options: Pick<ClientOptions, "url" | "apiKey" | "userAgent">, spec: RequestSpec): { url: string; init: RequestInit } {
  const method = spec.method ?? "GET";
  const userAgent = options.userAgent ?? "loglane-cli";
  // The api files what the CLI does under origin "cli" in its internal events.
  const headers: Record<string, string> = {
    accept: "application/json",
    "user-agent": userAgent,
    "x-loglane-client": "cli",
    "x-loglane-client-version": userAgent.split("/")[1] ?? "",
    ...spec.headers,
  };
  if (!spec.noAuth && options.apiKey) headers.authorization = `Bearer ${options.apiKey}`;
  let body: string | undefined;
  if (spec.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(spec.body);
  } else if (method !== "GET" && method !== "DELETE") {
    headers["content-type"] = "application/json";
    body = "{}";
  }
  return { url: buildUrl(options.url, spec.path, spec.query), init: { method, headers, body } };
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export class ApiClient {
  constructor(readonly options: ClientOptions) {}

  get url(): string {
    return this.options.url;
  }

  /** Sends the request and returns the status and body, whatever the status. */
  async raw(spec: RequestSpec): Promise<RawResponse> {
    const { url, init } = buildRequest(this.options, spec);
    this.options.log?.(`> ${init.method} ${url}${init.headers && "authorization" in (init.headers as Record<string, string>) ? " (Bearer llk_…)" : ""}`);
    const signal = this.options.timeoutMs ? AbortSignal.timeout(this.options.timeoutMs) : undefined;
    let response: Response;
    try {
      response = await this.options.fetch(url, { ...init, signal });
    } catch (error) {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw new CLIError("Request timed out", ExitCode.TIMEOUT, "Raise --timeout");
      const message = error instanceof Error ? error.message : String(error);
      throw new CLIError(`Could not reach ${this.options.url}: ${message}`, ExitCode.NETWORK, "Check --url and your network");
    }
    this.options.log?.(`< ${response.status} ${response.statusText}`);
    return { status: response.status, ok: response.ok, body: await readBody(response) };
  }

  /** Sends the request and returns the JSON body, or throws the server's error. */
  async request<T = unknown>(spec: RequestSpec): Promise<T> {
    const response = await this.raw(spec);
    if (!response.ok) throw mapApiError(response.status, response.body);
    if (typeof response.body === "string" && /^\s*</.test(response.body)) {
      throw new CLIError(`${this.options.url} answered with a web page, not the Loglane API`, ExitCode.GENERAL, "Check that --url is the Loglane web app origin");
    }
    return response.body as T;
  }

  get<T = unknown>(path: string, query?: Record<string, QueryValue>): Promise<T> {
    return this.request<T>({ method: "GET", path, query });
  }

  post<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>({ method: "POST", path, body });
  }

  patch<T = unknown>(path: string, body: unknown): Promise<T> {
    return this.request<T>({ method: "PATCH", path, body });
  }

  delete<T = unknown>(path: string): Promise<T> {
    return this.request<T>({ method: "DELETE", path });
  }
}

export const enc = encodeURIComponent;

import { Exception } from "./exceptions";
import { wait } from "./size";

export type ContainerInstance = "lite" | "standard-1" | "standard-2" | "standard-3" | "standard-4";

export interface ContainerHostOptions {
  image: string;
  instance: ContainerInstance;
  env: Record<string, string>;
  port: number;
  inactivityTimeoutMs: number;
  readyTimeoutMs?: number;
}

const DEFAULT_READY_TIMEOUT_MS = 30_000;
const READY_POLL_MS = 100;

type HostedContainer = Pick<Container, "running" | "start" | "setInactivityTimeout" | "getTcpPort" | "destroy">;

// Serves one port of a Durable Object's container: starts it on demand, waits until the port
// accepts a connection, and keeps the inactivity timeout set across Durable Object restarts.
export class ContainerHost {
  private ready: Promise<void> | null = null;

  constructor(
    private readonly container: HostedContainer,
    private readonly options: ContainerHostOptions,
    private readonly sleep: (ms: number) => Promise<unknown> = wait,
  ) {}

  // Call from the Durable Object constructor inside blockConcurrencyWhile: the inactivity
  // timeout does not survive a Durable Object restart.
  async resume(): Promise<void> {
    if (this.container.running) await this.container.setInactivityTimeout(this.options.inactivityTimeoutMs);
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureReady();
    return this.container.getTcpPort(this.options.port).fetch(await toContainerRequest(request));
  }

  private ensureReady(): Promise<void> {
    if (this.ready === null || !this.container.running) {
      this.ready = this.startAndWait().catch((error) => {
        this.ready = null;
        throw error;
      });
    }
    return this.ready;
  }

  private async startAndWait(): Promise<void> {
    if (!this.container.running) {
      this.container.start({ image: this.options.image, instance: this.options.instance, env: this.options.env, enableInternet: true });
    }
    try {
      await this.container.setInactivityTimeout(this.options.inactivityTimeoutMs);
      await this.waitForPort();
    } catch (error) {
      await this.container.destroy();
      throw error;
    }
  }

  private async waitForPort(): Promise<void> {
    const timeoutMs = this.options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    const attempts = Math.max(1, Math.ceil(timeoutMs / READY_POLL_MS));
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        // Any HTTP response means the server accepts connections.
        const probe = await this.container.getTcpPort(this.options.port).fetch("http://container/", { method: "GET" });
        await probe.arrayBuffer();
        return;
      } catch (error) {
        lastError = error;
        await this.sleep(READY_POLL_MS);
      }
    }
    throw new Exception("The container port did not accept connections in time", 500, {
      port: this.options.port,
      timeoutMs,
      cause: lastError instanceof Error ? lastError.message : String(lastError),
    });
  }
}

// A container port speaks plain HTTP only. Callers address the container by any origin, so keep
// the path and query and drop the scheme and host. The body is read in full first: a streamed
// body arriving over RPC closes the container connection.
async function toContainerRequest(request: Request): Promise<Request> {
  const url = new URL(request.url);
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  return new Request(`http://container${url.pathname}${url.search}`, { method: request.method, headers: request.headers, body });
}

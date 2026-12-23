import { DurableObject } from "cloudflare:workers";
import { Exception } from "@loglane/core";
import { ContainerHost } from "@loglane/core/container-host";
import type { Bindings } from "./bindings";

// The container runs Python, PyIceberg and the expiry script, and holds the catalog write token.
export class LakeOps extends DurableObject<Bindings> {
  private readonly host: ContainerHost;

  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    const container = ctx.container;
    if (!container) throw new Exception("The LakeOps container binding is not configured", 500);
    this.host = new ContainerHost(container, {
      image: container.images["lake-ops"] as string,
      instance: "standard-1",
      env: { PORT: "8080", LAKE_CATALOG_TOKEN: env.LAKE_CATALOG_TOKEN ?? "" },
      port: 8080,
      inactivityTimeoutMs: 10 * 60 * 1000,
    });
    void ctx.blockConcurrencyWhile(() => this.host.resume());
  }

  async expire(body: string): Promise<{ status: number; body: string }> {
    const response = await this.host.fetch(new Request("http://lake-ops/expire", { method: "POST", headers: { "content-type": "application/json" }, body }));
    return { status: response.status, body: await response.text() };
  }
}

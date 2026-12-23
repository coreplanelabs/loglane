import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { QueryRunner, WaeSqlClient } from "./clients";

type Failure = Error & { metadata?: Record<string, unknown>; cause?: unknown };

const noWae = { query: async () => [] };

describe("store failures", () => {
  afterEach(() => {
    (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.();
  });

  test("a rejected fast path query names no provider, and its body stays in the logged cause", async () => {
    spyOn(globalThis, "fetch").mockResolvedValue(new Response("Workers Analytics Engine: type error", { status: 422 }));
    const client = new WaeSqlClient({ CLOUDFLARE_ACCOUNT_ID: "acct", ANALYTICS_ENGINE_API_TOKEN: "token" });

    const failure = (await client.query("SELECT 1").catch((error: unknown) => error)) as Failure;

    expect(failure.message).not.toMatch(/analytics engine|cloudflare|workers/i);
    expect(failure.metadata).toEqual({ engine: "fast-path", status: 422, providerFailure: true });
    expect(failure.cause).toEqual({ body: "Workers Analytics Engine: type error" });
  });

  test("a rejected lake query keeps the engine message out of the metadata", async () => {
    const lake = { execute: async () => ({ error: { kind: "rejected" as const, code: "400", message: "Basin SQL: invalid regex" } }) };
    const runner = new QueryRunner(lake as never, noWae, false);

    const failure = (await runner.runLake("SELECT 1").catch((error: unknown) => error)) as Failure;

    expect(JSON.stringify(failure.metadata)).not.toMatch(/basin sql|invalid regex/i);
    expect(failure.metadata).toMatchObject({ engine: "lake", code: "400", kind: "rejected", providerFailure: false });
    expect(failure.cause).toEqual({ engineError: "Basin SQL: invalid regex" });
  });
});

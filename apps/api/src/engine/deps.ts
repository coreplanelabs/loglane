import { Exception } from "@loglane/core";
import { BasinSqlClient } from "@loglane/basin-sql";
import type { Bindings } from "../bindings";
import { retentionFloorMs } from "../retention";
import { WaeSqlClient } from "./clients";
import type { EngineDeps } from "./run-query";

type StoreEnv = Pick<Bindings, "CLOUDFLARE_ACCOUNT_ID" | "BASIN_SQL_TOKEN" | "ANALYTICS_ENGINE_API_TOKEN">;

// Queries go to Basin SQL and the Analytics Engine SQL API, both of which need the account and the runtime
// token. Without them every query fails upstream with an error that says nothing useful, so refuse first
// and name what is missing. A deployment made by `loglane install` always has them; local dev often not.
export function assertQueryStoreConfigured(env: StoreEnv, needs: Array<keyof StoreEnv> = ["CLOUDFLARE_ACCOUNT_ID", "BASIN_SQL_TOKEN", "ANALYTICS_ENGINE_API_TOKEN"]): void {
  const missing = needs.filter((name) => !env[name]);
  if (missing.length === 0) return;
  throw new Exception(
    `Querying is not set up: the api worker has no ${missing.join(", ")}. Run \`loglane deploy\`, or for local development add them to apps/api/.dev.vars to query a deployed lake.`,
    503,
    { code: "query_store_not_configured", missing },
  );
}

export function engineDeps(env: Bindings): EngineDeps {
  assertQueryStoreConfigured(env);
  return { lake: new BasinSqlClient(env), wae: new WaeSqlClient(env), waeDataset: env.TELEMETRY_EVENTS_DATASET, waeEarliestMs: retentionFloorMs(env, new Date()) };
}

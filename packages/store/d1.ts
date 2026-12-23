import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schemas";

export interface StoreEnv {
  DB: D1Database;
}

export function getDrizzleClient(env: StoreEnv) {
  return drizzle(env.DB, { schema });
}

export type DrizzleClient = ReturnType<typeof getDrizzleClient>;

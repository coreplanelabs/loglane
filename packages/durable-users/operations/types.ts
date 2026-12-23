import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type * as schema from "../schemas";

// biome-ignore lint/suspicious/noExplicitAny: the run result differs between drivers.
export type UserDB = BaseSQLiteDatabase<"sync", any, typeof schema>;

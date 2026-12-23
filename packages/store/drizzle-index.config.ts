import { defineConfig } from "drizzle-kit";

// The DO index database (binding DO_INDEX): `bunx drizzle-kit generate --config drizzle-index.config.ts`.
export default defineConfig({
  dialect: "sqlite",
  schema: "./index-schemas/index.ts",
  out: "./drizzle-index",
});

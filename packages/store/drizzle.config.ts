import { defineConfig } from "drizzle-kit";

// `bun run drizzle:generate` writes a migration into ./drizzle after a schema change. Migrations are
// applied by wrangler (`wrangler d1 migrations apply`, which `loglane deploy` runs), with the D1
// binding's migrations_dir pointing at this folder, so no API token is needed to migrate.
export default defineConfig({
  dialect: "sqlite",
  schema: "./schemas/index.ts",
  out: "./drizzle",
});

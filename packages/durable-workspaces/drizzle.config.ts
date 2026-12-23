import { defineConfig } from "drizzle-kit";

// Each workspace's Durable Object has its own SQLite database. `bun run drizzle:generate` writes a
// migration into ./drizzle (and drizzle/migrations.js, which the object imports) after a schema change;
// the object applies pending migrations when it starts.
export default defineConfig({
  dialect: "sqlite",
  driver: "durable-sqlite",
  schema: "./schemas/index.ts",
  out: "./drizzle",
});

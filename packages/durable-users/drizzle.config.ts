import { defineConfig } from "drizzle-kit";

// Each person's Durable Object has its own SQLite database; `bun run drizzle:generate` after a schema change.
export default defineConfig({
  dialect: "sqlite",
  driver: "durable-sqlite",
  schema: "./schemas/index.ts",
  out: "./drizzle",
});

import { defineConfig } from "drizzle-kit";

// Only commands that talk to a database need this; `generate` runs without one.
const connectionString = process.env.DATABASE_URL ?? "";

export default defineConfig({
  schema: "./src/lib/db/schemas/*.ts",
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: connectionString,
  },
});

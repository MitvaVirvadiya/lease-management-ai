import { defineConfig } from "vitest/config";

// The DB-backed tests share one Postgres and clear its tables, so files must not run in parallel.
export default defineConfig({ test: { fileParallelism: false } });

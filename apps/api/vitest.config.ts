import { defineConfig } from "vitest/config";

// Tests always use the LOCAL docker database, never the DATABASE_URL from .env (which could point at a real one).
export default defineConfig({
  test: {
    fileParallelism: false,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/lease_os",
      JWT_SECRET: "test-secret-test-secret-test-secret-1234",
      INVITE_CODE: "let-me-in",
      NODE_ENV: "test",
    },
  },
});

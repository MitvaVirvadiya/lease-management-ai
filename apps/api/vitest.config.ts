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
      // local S3 look-alike from docker-compose; AGENTS_URL is set per test file to a fake agents server
      S3_BUCKET: "lease-pdfs",
      S3_ENDPOINT: "http://localhost:9090",
      S3_REGION: "us-east-1",
      AWS_ACCESS_KEY_ID: "local",
      AWS_SECRET_ACCESS_KEY: "local",
      AGENTS_API_KEY: "test-agents-key",
    },
  },
});

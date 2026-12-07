import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    pool: "forks",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: "test",
      DB_PATH: ":memory:",
      STORAGE_DIR: "./storage-test",
      ENABLE_OUTBOUND_FETCH: "false",
      MOCK_DISCOVERY: "true",
      MATCH_MIN_SCORE: "100",
      SERVE_WEB: "false",
      SESSION_SECRET: "test-secret-do-not-use-in-production-1234",
      EMAIL_ADAPTER: "outbox",
      SEARCH_PROVIDER: "none",
      SEARCH_API_KEY: "",
      SEARCH_ENGINE_ID: "",
      // Lens providers are read from these; keep a developer .env from leaking in.
      SERPER_API_KEY: "",
      SEARCHAPI_API_KEY: "",
      PUBLIC_BASE_URL: "",
      // Tests must never send real email, even when a developer has SMTP filled in .env.
      SMTP_HOST: "",
      SMTP_USER: "",
      SMTP_PASS: "",
      SMTP_FROM: "",
      REQUEST_EMAIL_TO: "",
    },
  },
});

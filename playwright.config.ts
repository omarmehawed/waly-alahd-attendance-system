import { defineConfig } from "@playwright/test";

const TEST_DB_URL =
  process.env.E2E_DATABASE_URL ??
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 120_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    launchOptions: {
      executablePath:
        process.env.CHROMIUM_EXECUTABLE_PATH ?? "/snap/bin/chromium",
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    },
  },
  webServer: {
    command: "npx next dev -p 3100 -H 127.0.0.1",
    url: "http://127.0.0.1:3100/login",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      NEXT_DIST_DIR: ".next-e2e",
      NODE_ENV: "test",
      PORT: "3100",
      DATABASE_URL: TEST_DB_URL,
      APP_URL: "http://127.0.0.1:3100",
      AUTH_URL: "http://127.0.0.1:3100",
      AUTH_SECRET:
        process.env.AUTH_SECRET ??
        "waly-alahd-dev-secret-key-min-32-chars-2026-secure",
    },
  },
});

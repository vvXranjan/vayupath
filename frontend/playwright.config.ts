import { defineConfig } from "@playwright/test";

/** Runs the built page against the real server with the simulator. Nothing outside is contacted. */
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  // On GitHub, name each failing test on the page of the run.
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: "http://127.0.0.1:8099",
    viewport: { width: 1000, height: 640 },
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
    },
  },
  webServer: {
    command: "uv run --no-sync python -m vayupath serve --port 8099",
    cwd: "../backend",
    url: "http://127.0.0.1:8099/api/health",
    reuseExistingServer: false,
    env: { VAYU_SOURCE: "simulator", VAYU_ALWAYS_POLL: "true", VAYU_WRITE_LOG: "false", VAYU_WEATHER: "false", VAYU_PICTURES: "false" },
  },
});

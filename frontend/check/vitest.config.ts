import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["check/*.check.ts"], testTimeout: 300_000, silent: false, reporters: ["verbose"] } });

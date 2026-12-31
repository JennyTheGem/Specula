import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "**/.claude/**"],
    projects: [{ test: { name: "node", environment: "node", include: ["{backend,bot}/src/**/*.test.ts", "shared/**/*.test.ts", "scripts/**/*.test.mjs"], testTimeout: 60_000 } }, "frontend"],
  },
});

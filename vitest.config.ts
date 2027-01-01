import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "**/.claude/**"],
    projects: [
      {
        test: {
          name: "node",
          environment: "node",
          include: ["{backend,bot}/src/**/*.test.ts", "shared/**/*.test.ts", "scripts/**/*.test.mjs"],
          testTimeout: 60_000,
          expect: { poll: { timeout: 15_000 } },
          // Of test.concurrent, in one file. Each one is mostly a process.
          maxConcurrency: 3,
        },
      },
      "frontend",
    ],
  },
});

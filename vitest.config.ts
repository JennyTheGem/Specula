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
      // Pages. jsdom takes over a second for each file.
      "frontend",
      // No page: one that needs it says so in its first line, with Testing Library it is a .test.tsx.
      { root: "frontend", test: { name: "frontend-node", environment: "node", include: ["src/**/*.test.ts"], setupFiles: "src/testClock.ts", testTimeout: 60_000 } },
    ],
  },
});

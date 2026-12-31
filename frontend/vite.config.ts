import react from "@vitejs/plugin-react";
import { join, resolve } from "node:path";
import { loadEnv, type Plugin } from "vite";
import { configDefaults, defineConfig } from "vitest/config";

const SAMPLE_OUT = "dist-sample";

/** One sentence, without the lines of code behind it. */
const stop = (text: string) => {
  throw Object.assign(new Error(text), { stack: text });
};

/** What a build may not be. */
const guard: Plugin = {
  name: "specula-guard",
  apply: "build",
  configResolved({ mode, root, build }) {
    if (mode === "sample" && resolve(root, build.outDir) !== join(root, SAMPLE_OUT)) stop(`A build with sample data only goes into frontend/${SAMPLE_OUT}.`);
  },
};

export default defineConfig(({ mode }) => {
  const { PORT = "8080" } = loadEnv(mode, join(import.meta.dirname, ".."), "PORT");
  return {
    plugins: [react(), guard],
    // One chunk, served from the user's own machine.
    build: { outDir: mode === "sample" ? SAMPLE_OUT : "dist", chunkSizeWarningLimit: 1200 },
    server: {
      port: 5700,
      // The backend compares Origin with the Host the browser asked.
      proxy: { "/api": { target: `http://127.0.0.1:${PORT}`, changeOrigin: false } },
      // Else a file read in the middle of a save stays empty.
      watch: { awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 20 } },
    },
    test: { name: "frontend", environment: "jsdom", setupFiles: "src/testClock.ts", testTimeout: 60_000, exclude: [...configDefaults.exclude, "**/.claude/**"] },
  };
});

import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => {
  const { PORT = "8080" } = loadEnv(mode, "..", "PORT");
  return {
    plugins: [react()],
    // One chunk, served from the user's own machine.
    build: { chunkSizeWarningLimit: 1200 },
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

import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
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
  configResolved({ mode, root, build, isProduction }) {
    // import.meta.env.DEV would be true in it.
    if (!isProduction) stop(`A build needs NODE_ENV to be production or not set, but it is ${process.env.NODE_ENV}.`);
    if (mode === "sample" && resolve(root, build.outDir) !== join(root, SAMPLE_OUT)) stop(`A build with sample data only goes into frontend/${SAMPLE_OUT}.`);
  },
};

const MAP = "sample-map.html";
const readMap = () => readFileSync(join(import.meta.dirname, "sample", MAP));

/** The map of the sample servers, for the dev server and the sample build only. */
const sampleMap = (mode: string): Plugin => ({
  name: "specula-sample-map",
  configureServer: ({ middlewares }) =>
    void middlewares.use(`/${MAP}`, (_request, response) => void response.writeHead(200, { "content-type": "text/html;charset=utf-8", "cache-control": "no-cache" }).end(readMap())),
  generateBundle() {
    if (mode === "sample") this.emitFile({ type: "asset", fileName: MAP, source: readMap() });
  },
});

export default defineConfig(({ mode }) => {
  const { PORT = "8080" } = loadEnv(mode, join(import.meta.dirname, ".."), "PORT");
  return {
    plugins: [react(), guard, sampleMap(mode)],
    // One chunk, served from the user's own machine. The licenses of what is in it lie beside it.
    build: { outDir: mode === "sample" ? SAMPLE_OUT : "dist", chunkSizeWarningLimit: 1200, license: { fileName: "licenses.txt" } },
    server: {
      port: 5700,
      // The backend compares Origin with the Host the browser asked.
      proxy: { "/api": { target: `http://127.0.0.1:${PORT}`, changeOrigin: false } },
      // Else a file read in the middle of a save stays empty.
      watch: { awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 20 } },
    },
    test: { name: "frontend", environment: "jsdom", include: ["src/**/*.test.tsx"], setupFiles: ["src/testClock.ts", "src/testPage.ts"], testTimeout: 60_000, exclude: [...configDefaults.exclude, "**/.claude/**"] },
  };
});

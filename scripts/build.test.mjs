import { fileURLToPath } from "node:url";
import { resolveConfig } from "vite";
import { afterEach, expect, test, vi } from "vitest";

const root = fileURLToPath(new URL("../frontend", import.meta.url));
const built = async (mode, outDir) => (await resolveConfig({ root, mode, build: { outDir } }, "build", mode)).build.outDir;

afterEach(() => vi.unstubAllEnvs());

test("only a production build is made", async () => {
  for (const env of ["development", "test"]) {
    vi.stubEnv("NODE_ENV", env);
    for (const mode of ["production", "sample"]) await expect(built(mode)).rejects.toThrow("A build needs NODE_ENV to be production");
  }
});

test("a build with sample data only goes into its own folder", async () => {
  vi.stubEnv("NODE_ENV", "production");
  expect([await built("production"), await built("sample")]).toEqual(["dist", "dist-sample"]);
  for (const outDir of ["dist", "./dist/", "dist-sample/../dist", "../dist", "dist-sample/dist"]) await expect(built("sample", outDir)).rejects.toThrow("only goes into frontend/dist-sample");
});

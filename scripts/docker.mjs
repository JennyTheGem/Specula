// Starts Specula in Docker from this folder, or brings it up to date with what is in it. docs/docker.md has the rest.
// Usage: npm run docker
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { makeKeys } from "./make-key.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function run() {
  const file = join(ROOT, ".env");
  const added = makeKeys(file);
  if (added.length) console.log(`Added a new ${added.join(" and a new ")} to .env. Keep a copy of the file.`);

  const { DATA_FOLDER, PORT, PUBLIC_URL } = { ...parseEnv(readFileSync(file, "utf8")), ...process.env };
  if (DATA_FOLDER && process.platform !== "linux") throw new Error("DATA_FOLDER is only for Linux. Leave it empty in .env, then Docker Desktop keeps the data.");
  // Docker gives a folder that is still empty to the user Specula runs as.
  if (DATA_FOLDER) mkdirSync(resolve(ROOT, DATA_FOLDER.replace(/^~(?=\/|$)/, () => homedir())), { recursive: true, mode: 0o700 });

  // One that failed is tried again later and later, and counts as broken meanwhile. A fresh start is seen as one.
  const compose = (...args) => spawnSync("docker", ["compose", ...args], { cwd: ROOT, encoding: "utf8" }).stdout ?? "";
  if (/^(restarting|running) (?!healthy)/m.test(compose("ps", "--all", "--format", "{{.State}} {{.Health}}", "backend"))) compose("stop", "backend");

  const { error, status } = spawnSync("docker", ["compose", "up", "--build", "--detach", "--wait"], {
    cwd: ROOT,
    stdio: "inherit",
    // They have the time in them, so the same image would count as a new one and everything would start again.
    env: { ...process.env, BUILDX_NO_DEFAULT_ATTESTATIONS: "1" },
  });
  if (error) throw new Error(error.code === "ENOENT" ? "Docker is not installed, see docs/docker.md." : `Docker could not be started: ${error.message}`);
  if (status !== 0) throw new Error('Specula did not start. The lines above say why, or "docker compose logs backend".');
  console.log(`\nSpecula runs on ${PUBLIC_URL || `http://localhost:${PORT || 8080}`}\nThe first time it asks for a setup code. This shows it: docker compose logs backend`);
}

try {
  run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

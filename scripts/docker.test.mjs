import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";

const ADDRESS = "https://specula.example.org";
const DESKTOP = { status: 0, stdout: "Docker Desktop\n" };
const LINUX = { status: 0, stdout: "Debian GNU/Linux 13 (trixie)\n" };
const MISSING = { error: { code: "ENOENT" }, status: null, stdout: null };
const CONFIG = "docker compose config --format json";
const INFO = "docker info --format {{.OperatingSystem}}";

/** What Compose makes of all its files, with this address for the backend. */
const compose = (address) => ({ status: 0, stdout: JSON.stringify({ services: { backend: { environment: { PUBLIC_URL: address } } } }) });

/** A made up docker in the process of the script, which takes itself for Linux, so DATA_FOLDER works on Windows too. */
const fake = (config, info) => `data:text/javascript,${encodeURIComponent(`import child from "node:child_process"; import { syncBuiltinESMExports } from "node:module";
Object.defineProperty(process, "platform", { value: "linux" });
child.spawnSync = (file, args) => { console.log("asked: " + [file, ...args].join(" ")); return args[0] === "info" ? ${JSON.stringify(info)} : args[1] === "config" ? ${JSON.stringify(config)} : { status: 0, stdout: "" }; };
syncBuiltinESMExports();`)}`;

/** npm run docker in a folder of its own with these answers of "docker compose config" and "docker info". */
function start(config, info, env = "") {
  const folder = mkdtempSync(join(tmpdir(), "specula-start-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, "scripts"));
  for (const name of ["docker.mjs", "make-key.mjs"]) copyFileSync(fileURLToPath(new URL(name, import.meta.url)), join(folder, "scripts", name));
  writeFileSync(join(folder, ".env"), `${env}DATA_FOLDER=./data\n`);
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(PUBLIC_URL|DATA_FOLDER|PORT)$/i.test(name)));
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", fake(config, info), join(folder, "scripts", "docker.mjs")], { env: own, encoding: "utf8" });
  const asked = [...stdout.matchAll(/^asked: (.*)$/gm)].map(([, call]) => call);
  return { status, stderr, asked, made: existsSync(join(folder, "data")), runsOn: /^Specula runs on (.*)$/m.exec(stdout)?.[1] };
}

const started = expect.arrayContaining([expect.stringMatching(/^docker compose up /)]);

test("with Docker Desktop a PUBLIC_URL stops it before anything is made or started, wherever Compose has it from", () => {
  const stderr = "PUBLIC_URL does not work with Docker Desktop: leave it empty in .env (or compose.override.yaml), then Specula works on this computer.\n";
  expect(start(compose(ADDRESS), DESKTOP)).toEqual({ status: 1, stderr, asked: [CONFIG, INFO], made: false });
});

test("on Docker Engine a PUBLIC_URL goes on", () => {
  const { status, asked, made, runsOn } = start(compose(ADDRESS), LINUX);
  expect([status, asked.slice(0, 2), made, runsOn]).toEqual([0, [CONFIG, INFO], true, ADDRESS]);
  expect(asked).toEqual(started);
});

test("without a PUBLIC_URL for the backend Docker Desktop goes on and is not asked what it is", () => {
  const { status, asked, runsOn } = start(compose(""), DESKTOP, `PUBLIC_URL=${ADDRESS}\n`);
  expect([status, runsOn]).toEqual([0, "http://localhost:8080"]);
  expect(asked).not.toContain(INFO);
  expect(asked).toEqual(started);
});

const NO_ANSWER = "Docker does not answer: start it, or see the lines above, then try again.\n";

test.each([
  ["does not run", { status: 1, stdout: "\n" }, NO_ANSWER],
  ["says nothing", { status: 0, stdout: "\n" }, NO_ANSWER],
  ["cannot be started", { error: { code: "EACCES", message: "spawnSync docker EACCES" }, status: null, stdout: null }, "Docker could not be started: spawnSync docker EACCES\n"],
])("with a PUBLIC_URL it does not go on when Docker %s", (_, info, stderr) => {
  expect(start(compose(ADDRESS), info)).toEqual({ status: 1, stderr, asked: [CONFIG, INFO], made: false });
});

test.each([
  ["Docker is not installed", MISSING, "Docker is not installed, see docs/docker.md.\n"],
  ["Compose cannot read its files", { status: 15, stdout: "" }, "Docker cannot read Specula's settings, the lines above say why.\n"],
])("it does not go on when %s", (_, config, stderr) => {
  expect(start(config, LINUX)).toEqual({ status: 1, stderr, asked: [CONFIG], made: false });
});

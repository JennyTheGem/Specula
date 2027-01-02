// Starts Specula in Docker from this folder, or brings it up to date with what is in it. docs/docker.md has the rest.
// Usage: npm run docker
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { makeKeys } from "./make-key.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const NOT_INSTALLED = "Docker is not installed, see docs/docker.md.";
const NOT_READ = "Docker cannot read Specula's settings, the lines above say why.";

/** Docker's answer to a call that changes nothing. Its own errors are shown. */
function ask(problem, ...args) {
  const { error, status, stdout } = spawnSync("docker", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (error) throw new Error(error.code === "ENOENT" ? NOT_INSTALLED : `Docker could not be started: ${error.message}`);
  if (status !== 0 || !stdout.trim()) throw new Error(problem);
  return stdout;
}

/** The services and networks as Compose reads them, also from compose.override.yaml. */
const settingsNow = () => JSON.parse(ask(NOT_READ, "compose", "config", "--format", "json"));

/** The PUBLIC_URL the backend will get. With Docker Desktop, which there is for Linux too, every call of a container looks like one of this computer: a mod could claim any address and get past the limit on password tries. Only with an address of this computer the backend believes none. */
async function publicAddress({ backend, entrance }) {
  const address = backend.environment?.PUBLIC_URL;
  if (address && ask("Docker does not answer: start it, or see the lines above, then try again.", "info", "--format", "{{.OperatingSystem}}").includes("Docker Desktop")) {
    // Only here: an older Node cannot read it.
    const { opensHere } = await import("../backend/src/config.ts");
    const ports = (entrance?.ports ?? []).map(({ published }) => Number(published)).filter((port) => port > 0);
    if (!ports.length) throw new Error("With Docker Desktop PUBLIC_URL needs a fixed port for Specula, and PORT in .env or compose.override.yaml gives it none: leave PUBLIC_URL empty.");
    // compose.yaml publishes it on 127.0.0.1 only, so [::1] and 127.0.0.2 would open nothing.
    if (!opensHere(address) || !["localhost", "127.0.0.1"].includes(new URL(address).hostname) || !ports.includes(Number(new URL(address).port || 80)))
      throw new Error(`With Docker Desktop PUBLIC_URL can only be an address of this computer with the port of Specula: write PUBLIC_URL=http://localhost:${ports[0]} in .env (or compose.override.yaml), or leave it empty.`);
  }
  return address;
}

/** The same rule as in backend/src/docker/settings.ts, where the Docker helper ends with any other. */
function isName(value) {
  if (!/^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Intl also takes europe/berlin, but as TZ Node counts it as UTC. For GMT it has no name, and UTC is right. */
function isTimeZone(value) {
  const before = process.env.TZ;
  process.env.TZ = value;
  const { timeZone = "" } = Intl.DateTimeFormat().resolvedOptions();
  if (before === undefined) delete process.env.TZ;
  else process.env.TZ = before;
  return isName(value) && (isName(timeZone) || /^(GMT|UTC)$/i.test(value));
}

/** Without a TZ in .env or the environment, Compose gets the one of this computer, or UTC, set here so that every later call of it sees the same. */
function takeTimeZone() {
  // An empty one would count for Compose instead of the one in .env.
  if (!process.env.TZ?.trim()) delete process.env.TZ;
  // Compose says itself what it reads, Node reads some lines of .env otherwise.
  if (/^TZ=.*\S/im.test(ask(NOT_READ, "compose", "config", "--environment"))) return;
  // Node may have no name at all, or one such as Etc/Unknown or +01:00.
  const { timeZone = "" } = Intl.DateTimeFormat().resolvedOptions();
  process.env.TZ = isTimeZone(timeZone) ? timeZone : "UTC";
}

/** What Docker answers, nothing when it fails. */
const quiet = (...args) => spawnSync("docker", args, { cwd: ROOT, encoding: "utf8" }).stdout ?? "";

function up(...args) {
  const { error, status } = spawnSync("docker", ["compose", "up", "--detach", ...args], {
    cwd: ROOT,
    stdio: "inherit",
    // They have the time in them, so the same image would count as a new one and everything would start again.
    env: { ...process.env, BUILDX_NO_DEFAULT_ATTESTATIONS: "1" },
  });
  if (error) throw new Error(error.code === "ENOENT" ? NOT_INSTALLED : `Docker could not be started: ${error.message}`);
  return status === 0;
}

/** Docker starts a broken bot again and again, so for a moment it looks as if it runs: it has to be the same start 5 seconds later. */
async function botRuns() {
  const look = () => quiet("inspect", "--format", "{{.State.Status}} {{.State.StartedAt}}", quiet("compose", "ps", "--all", "--quiet", "bot").trim());
  const before = look();
  await sleep(5000);
  return before.startsWith("running ") && look() === before;
}

async function run() {
  const file = join(ROOT, ".env");
  const added = makeKeys(file);
  if (added.length) console.log(`Added a new ${added.join(" and a new ")} to .env. Keep a copy of the file.`);

  const { DATA_FOLDER, PORT, DISCORD_BOT } = { ...parseEnv(readFileSync(file, "utf8")), ...process.env };
  if (DATA_FOLDER && process.platform !== "linux") throw new Error("DATA_FOLDER is only for Linux. Leave it empty in .env, then Docker Desktop keeps the data.");
  if (!/^[01]?$/.test(DISCORD_BOT ?? "")) throw new Error("DISCORD_BOT in .env can only be 0 or 1: write DISCORD_BOT=0 to turn the Discord bot off, or leave it empty to have it.");
  const zoneOfShell = process.env.TZ?.trim() && process.env.TZ;
  takeTimeZone();
  const { services, networks } = settingsNow();
  for (const { environment } of [services.backend, services["docker-helper"] ?? {}])
    if (environment?.TZ && !isTimeZone(environment.TZ)) throw new Error(`TZ in ${environment.TZ === zoneOfShell ? "the environment of this shell" : ".env (or compose.override.yaml)"} has to be the exact name of a time zone, with its capital letters, such as Europe/Berlin.`);
  const address = await publicAddress(services);
  // Docker gives a folder that is still empty to the user Specula runs as.
  if (DATA_FOLDER) mkdirSync(resolve(ROOT, DATA_FOLDER.replace(/^~(?=\/|$)/, () => homedir())), { recursive: true, mode: 0o700 });

  // One that failed is tried again later and later, and counts as broken meanwhile. A fresh start is seen as one.
  if (/^(restarting|running) (?!healthy)/m.test(quiet("compose", "ps", "--all", "--format", "{{.State}} {{.Health}}", "backend"))) quiet("compose", "stop", "backend");

  // Docker cannot make the bot's network new, as after another BOT_NET, while the bot is still in it.
  // One of the admin's own, from compose.override.yaml, may have no addresses here: Compose leaves it alone.
  const wants = networks?.bot?.ipam?.config?.[0]?.subnet;
  const has = wants && quiet("network", "inspect", "--format", "{{(index .IPAM.Config 0).Subnet}}", networks.bot.name).trim();
  if (has && has !== wants) quiet("compose", "rm", "--stop", "--force", "bot");

  // The bot comes after the rest and nobody waits for it, or a broken one would keep Specula from starting.
  if (!up("--build", "--wait", ...Object.keys(services).filter((name) => name !== "bot"))) throw new Error('Specula did not start. The lines above say why, or "docker compose logs backend".');
  // With DISCORD_BOT=0 this takes away one that runs.
  const botIsUp = !services.bot || up("--no-deps", "bot");
  const isOff = services.bot?.scale === 0;
  const zone = services.backend.environment?.TZ || "UTC";
  console.log(`\nSpecula runs on ${address || `http://localhost:${PORT || 8080}`}\nIts time zone is ${zone}. For another one ${zone === zoneOfShell ? "change TZ in the environment of this shell, it counts before .env," : "set TZ in .env"} and run npm run docker again.\nThe first time it asks for a setup code. This shows it: docker compose logs backend`);
  if (!botIsUp && isOff) console.log("\nThe Discord bot could not be turned off. The lines above say why.");
  else if (!botIsUp || (services.bot && !isOff && !(await botRuns()))) console.log('\nThe Discord bot does not run. The lines above say why, or "docker compose logs bot".');
}

try {
  await run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

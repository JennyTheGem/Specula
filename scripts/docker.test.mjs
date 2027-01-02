import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";

const ADDRESS = "https://specula.example.org";
const DESKTOP = { status: 0, stdout: "Docker Desktop\n" };
const LINUX = { status: 0, stdout: "Debian GNU/Linux 13 (trixie)\n" };
const MISSING = { error: { code: "ENOENT" }, status: null, stdout: null };
const ENVIRONMENT = "docker compose config --environment";
const CONFIG = "docker compose config --format json";
const INFO = "docker info --format {{.OperatingSystem}}";

/** What Compose makes of all its files, with this address for the backend and as many bots. */
const compose = (address, scale = 1) => ({ status: 0, stdout: JSON.stringify({ services: { backend: { environment: { PUBLIC_URL: address } }, entrance: { ports: [{ host_ip: "127.0.0.1", target: 8080, published: "8090" }] }, bot: { scale }, proxy: {} }, networks: { bot: { name: "specula_bot", ipam: { config: [{ subnet: "192.0.2.0/24" }] } } } }) });
const RUNS = { status: 0, stdout: "running 2027-01-02T10:00:00.1Z\n" };
const UP = "docker compose up --detach --build --wait backend entrance proxy";
const BOT_UP = "docker compose up --detach --no-deps bot";

/** A made up docker in the process of the script, which takes itself for Linux, so DATA_FOLDER works on Windows too. bot has what the looks at the bot find, one after the other, how starting it ends, and network what Docker says about its network. here is the time zone of the made up computer. noSettings: Compose knows its environment and then cannot read its files.
 * Compose takes TZ from the environment, also an empty one, and else from .env: each call says which one it would give the containers. */
const fake = (config, info, { looks = [RUNS, RUNS], botUp = 0, allUp = 0, network = { status: 1, stdout: "\n" }, here = "Europe/Berlin", noSettings = false } = {}) => `data:text/javascript,${encodeURIComponent(`import child from "node:child_process"; import { syncBuiltinESMExports } from "node:module"; import timers from "node:timers/promises";
import { readFileSync } from "node:fs"; import { join } from "node:path"; import { parseEnv } from "node:util";
const looks = ${JSON.stringify(looks)};
const resolved = Intl.DateTimeFormat.prototype.resolvedOptions;
Intl.DateTimeFormat.prototype.resolvedOptions = function () { return { ...resolved.call(this), ...(process.env.TZ === undefined && { timeZone: ${JSON.stringify(here)} ?? undefined }) }; };
const zoneOf = ({ cwd, env = process.env }) => env.TZ ?? parseEnv(readFileSync(join(cwd, ".env"), "utf8")).TZ;
const answer = (args, options) => {
  if (args[0] === "info") return ${JSON.stringify(info)};
  if (args[0] === "network") return ${JSON.stringify(network)};
  if (args[0] === "inspect") return looks.shift();
  if (args[1] === "up") return { status: args.at(-1) === "bot" ? ${botUp} : ${allUp} };
  if (args[1] !== "config") return { status: 0, stdout: "" };
  const made = ${JSON.stringify(config)};
  const zone = zoneOf(options);
  if (made.status !== 0) return made;
  if (args[2] === "--environment") return { status: 0, stdout: "PATH=x\\n" + (zone === undefined ? "" : "TZ=" + zone + "\\n") };
  if (${noSettings}) return { status: 15, stdout: "" };
  const settings = JSON.parse(made.stdout);
  settings.services.backend.environment.TZ = zone || "UTC";
  return { status: 0, stdout: JSON.stringify(settings) };
};
timers.setTimeout = async (time) => console.log("waited: " + time);
Object.defineProperty(process, "platform", { value: "linux" });
child.spawnSync = (file, args, options) => { console.log("asked: " + [file, ...args].join(" ")); if (args[0] === "compose" && args[2] !== "--environment") console.log("zone: " + (zoneOf(options) || "UTC")); return answer(args, options); };
syncBuiltinESMExports();`)}`;

/** npm run docker in a folder of its own with these answers of "docker compose config" and "docker info". shell: what the environment has more. */
function run(config, info, env = "", bot = {}, shell = {}) {
  const folder = mkdtempSync(join(tmpdir(), "specula-start-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  for (const name of ["scripts/docker.mjs", "scripts/make-key.mjs", "backend/src/config.ts", "backend/src/auth/limits.ts", "backend/src/docker/settings.ts"]) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    copyFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), join(folder, name));
  }
  writeFileSync(join(folder, ".env"), `${env}DATA_FOLDER=./data\n`);
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(PUBLIC_URL|DATA_FOLDER|PORT|DISCORD_BOT|TZ)$/i.test(name)));
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", fake(config, info, bot), join(folder, "scripts", "docker.mjs")], { env: { ...own, ...shell }, encoding: "utf8" });
  const asked = [...stdout.matchAll(/^asked: (.*)$/gm)].map(([, call]) => call);
  const result = { status, stderr, asked, made: existsSync(join(folder, "data")), runsOn: /^Specula runs on (.*)$/m.exec(stdout)?.[1], bot: /^The Discord bot .*$/m.exec(stdout)?.[0] };
  return { result, stdout, dotEnv: readFileSync(join(folder, ".env"), "utf8") };
}
const start = (...args) => run(...args).result;

const started = expect.arrayContaining([expect.stringMatching(/^docker compose up /)]);

test.each([ADDRESS, "https://localhost:8090", "http://localhost.example.org:8090", "http://localhost.:8090", "http://127.0.0.1.example.org:8090", "http://a@localhost:8090", "localhost:8090", "http://localhost", "http://localhost:8080", "http://[::1]:8090", "http://127.0.0.2:8090"])("with Docker Desktop PUBLIC_URL=%s stops it before anything is made or started, wherever Compose has it from", (address) => {
  const stderr = "With Docker Desktop PUBLIC_URL can only be an address of this computer with the port of Specula: write PUBLIC_URL=http://localhost:8090 in .env (or compose.override.yaml), or leave it empty.\n";
  expect(start(compose(address), DESKTOP)).toEqual({ status: 1, stderr, asked: [ENVIRONMENT, CONFIG, INFO], made: false });
});

test.each([[{ target: 8080 }], [{ target: 8080, published: "8090-8099" }], [{ target: 8080, published: "0" }], undefined])("with Docker Desktop and no fixed port (%j) no PUBLIC_URL can be right, and none is proposed", (ports) => {
  const config = JSON.parse(compose("http://localhost:8080").stdout);
  config.services.entrance.ports = ports;
  const stderr = "With Docker Desktop PUBLIC_URL needs a fixed port for Specula, and PORT in .env or compose.override.yaml gives it none: leave PUBLIC_URL empty.\n";
  expect(start({ status: 0, stdout: JSON.stringify(config) }, DESKTOP)).toEqual({ status: 1, stderr, asked: [ENVIRONMENT, CONFIG, INFO], made: false });
});

test.each(["http://localhost:8090", "http://127.0.0.1:8090"])("with Docker Desktop PUBLIC_URL=%s goes on", (address) => {
  const { status, stderr, asked, runsOn } = start(compose(address), DESKTOP);
  expect([status, stderr, asked.slice(0, 3), runsOn]).toEqual([0, "", [ENVIRONMENT, CONFIG, INFO], address]);
  expect(asked).toEqual(started);
});

test("on Docker Engine a PUBLIC_URL goes on", () => {
  const { status, asked, made, runsOn } = start(compose(ADDRESS), LINUX);
  expect([status, asked.slice(0, 3), made, runsOn]).toEqual([0, [ENVIRONMENT, CONFIG, INFO], true, ADDRESS]);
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
  expect(start(compose(ADDRESS), info)).toEqual({ status: 1, stderr, asked: [ENVIRONMENT, CONFIG, INFO], made: false });
});

test.each([
  ["Docker is not installed", MISSING, "Docker is not installed, see docs/docker.md.\n"],
  ["Compose cannot read its files", { status: 15, stdout: "" }, "Docker cannot read Specula's settings, the lines above say why.\n"],
])("it does not go on when %s", (_, config, stderr) => {
  expect(start(config, LINUX)).toEqual({ status: 1, stderr, asked: [ENVIRONMENT], made: false });
});

test("it does not go on when Compose knows its environment but cannot read its files", () => {
  const stderr = "Docker cannot read Specula's settings, the lines above say why.\n";
  expect(start(compose(""), LINUX, "", { noSettings: true })).toEqual({ status: 1, stderr, asked: [ENVIRONMENT, CONFIG], made: false });
});

test.each(["off", "2", "no", "'0 '"])("DISCORD_BOT=%s stops it with a plain sentence before Docker is asked or anything is made", (value) => {
  const stderr = "DISCORD_BOT in .env can only be 0 or 1: write DISCORD_BOT=0 to turn the Discord bot off, or leave it empty to have it.\n";
  expect(start(compose(""), LINUX, `DISCORD_BOT=${value}\n`)).toEqual({ status: 1, stderr, asked: [], made: false });
});

const ups = (asked) => asked.filter((call) => call.startsWith("docker compose up "));
const BROKEN = 'The Discord bot does not run. The lines above say why, or "docker compose logs bot".';

test.each(["", "DISCORD_BOT=\n", "DISCORD_BOT=1\n"])("the bot starts after the rest, and only the rest is waited for (%j)", (env) => {
  const { status, asked, bot } = start(compose(""), LINUX, env);
  expect([status, ups(asked), bot]).toEqual([0, [UP, BOT_UP], undefined]);
});

test("with DISCORD_BOT=0 Compose is still asked for the bot, which takes away one that runs, and nobody looks whether it runs", () => {
  const { status, asked, bot } = start(compose("", 0), LINUX, "DISCORD_BOT=0\n", { looks: [] });
  expect([status, ups(asked), bot]).toEqual([0, [UP, BOT_UP], undefined]);
  expect(asked.join()).not.toContain("docker inspect");
  expect(start(compose("", 0), LINUX, "DISCORD_BOT=0\n", { botUp: 1 })).toMatchObject({ status: 0, bot: "The Discord bot could not be turned off. The lines above say why." });
});

test.each([
  ["cannot be started", { botUp: 1 }],
  ["waits for its next try", { looks: [{ status: 0, stdout: "restarting 2027-01-02T10:00:00.1Z\n" }, { status: 0, stdout: "restarting 2027-01-02T10:00:00.1Z\n" }] }],
  ["was started again meanwhile", { looks: [RUNS, { status: 0, stdout: "running 2027-01-02T10:00:03.1Z\n" }] }],
  ["is gone", { looks: [{ status: 1, stdout: "" }, { status: 1, stdout: "" }] }],
])("Specula runs also when the bot %s, and one line says so", (_, bot) => {
  expect(start(compose(""), LINUX, "", bot)).toMatchObject({ status: 0, runsOn: "http://localhost:8080", bot: BROKEN });
});

test.each([
  ["another BOT_NET takes the bot away before Specula starts, or its network could not change", { status: 0, stdout: "198.51.100.0/24\n" }, ["docker compose rm --stop --force bot", UP, BOT_UP]],
  ["with the same BOT_NET the bot stays", { status: 0, stdout: "192.0.2.0/24\n" }, [UP, BOT_UP]],
  ["without a network there is no bot to take away", { status: 1, stdout: "\n" }, [UP, BOT_UP]],
])("%s", (_, network, calls) => {
  const { status, asked } = start(compose(""), LINUX, "", { network });
  expect([status, asked.filter((call) => /^docker compose (up|rm) /.test(call))]).toEqual([0, calls]);
  expect(asked).toContain("docker network inspect --format {{(index .IPAM.Config 0).Subnet}} specula_bot");
});

test("a network of one's own for the bot, without addresses in the settings, is left alone", () => {
  const config = JSON.parse(compose("").stdout);
  config.networks.bot = { name: "mine", external: true };
  const { status, asked } = start({ status: 0, stdout: JSON.stringify(config) }, LINUX, "", { network: { status: 0, stdout: "198.51.100.0/24\n" } });
  expect([status, asked.filter((call) => /^docker compose (up|rm) /.test(call))]).toEqual([0, [UP, BOT_UP]]);
});

test("when Specula does not start the bot is not started either", () => {
  const { status, stderr, asked } = start(compose(""), LINUX, "", { allUp: 1 });
  expect([status, stderr, ups(asked)]).toEqual([1, 'Specula did not start. The lines above say why, or "docker compose logs backend".\n', [UP]]);
});

test.each([
  ["nobody names one, so it is the computer's", "", {}, "Europe/Berlin"],
  ["one in .env wins", "TZ=Europe/Paris\n", {}, "Europe/Paris"],
  ["UTC in .env wins too", "TZ=UTC\n", {}, "UTC"],
  ["GMT in .env wins too", "TZ=GMT\n", {}, "GMT"],
  ["one in the environment wins", "TZ=Europe/Paris\n", { TZ: "Asia/Tokyo" }, "Asia/Tokyo"],
  ["an empty one in .env counts as none", "TZ=\n", {}, "Europe/Berlin"],
  ["an empty one in the environment counts as none", "", { TZ: "" }, "Europe/Berlin"],
  ["an empty one in the environment does not hide the one in .env", "TZ=Europe/Paris\n", { TZ: "" }, "Europe/Paris"],
])("the time zone: %s, every call sees it and one line says it", (_, env, shell, zone) => {
  // Another BOT_NET, so also the call that takes the bot away is one of them.
  const { result, stdout, dotEnv } = run(compose(""), LINUX, env, { network: { status: 0, stdout: "198.51.100.0/24\n" } }, shell);
  const calls = result.asked.filter((call) => call.startsWith("docker compose ") && call !== ENVIRONMENT);
  expect(calls).toHaveLength(7);
  expect([result.status, [...stdout.matchAll(/^zone: (.*)$/gm)].map(([, seen]) => seen)]).toEqual([0, calls.map(() => zone)]);
  const where = shell.TZ ? "change TZ in the environment of this shell, it counts before .env," : "set TZ in .env";
  expect(stdout).toContain(`\nIts time zone is ${zone}. For another one ${where} and run npm run docker again.\n`);
  // Nothing of it goes into .env.
  expect(dotEnv.match(/^TZ=.*$/gm)).toEqual(env.match(/^TZ=.*$/gm));
});

test.each([[null], [""], ["Etc/Unknown"], ["+01:00"], ["Etc/Unknown", "TZ='  '\n"]])("when Node names the computer's time zone %j it stays UTC", (here, env = "") => {
  const { stdout } = run(compose(""), LINUX, env, { here });
  expect(new Set([...stdout.matchAll(/^zone: (.*)$/gm)].map(([, seen]) => seen))).toEqual(new Set(["UTC"]));
  expect(stdout).toContain("\nIts time zone is UTC. ");
});

test.each([
  ["Berlin in .env", "TZ=Berlin\n", {}, undefined, ".env (or compose.override.yaml)"],
  ["small letters in .env, which Node would take for UTC", "TZ=europe/berlin\n", {}, undefined, ".env (or compose.override.yaml)"],
  ["a comment in .env", "TZ='# mine'\n", {}, undefined, ".env (or compose.override.yaml)"],
  ["a path in the environment", "TZ=Europe/Paris\n", { TZ: ":/etc/localtime" }, undefined, "the environment of this shell"],
  ["one only for the Docker helper", "", {}, "Berlin", ".env (or compose.override.yaml)"],
])("a TZ that is no time zone stops it before anything is made or started: %s", (_, env, shell, helper, where) => {
  const config = JSON.parse(compose("").stdout);
  config.services["docker-helper"] = { environment: { TZ: helper } };
  const stderr = `TZ in ${where} has to be the exact name of a time zone, with its capital letters, such as Europe/Berlin.\n`;
  expect(start({ status: 0, stdout: JSON.stringify(config) }, LINUX, env, {}, shell)).toEqual({ status: 1, stderr, asked: [ENVIRONMENT, CONFIG], made: false });
});

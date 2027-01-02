// Builds the image, starts Specula in Docker as someone would from a fresh clone and looks at what really runs. It takes everything it made away again.
// Usage: node scripts/check-docker.mjs [port] [name of a Compose project that nothing uses]
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const [port = "8099", project = "specula-check"] = process.argv.slice(2);
const image = `${project}:local`;
// Not those of a Specula that runs here already.
const [front, bot, otherBot] = ["172.30.87", "172.30.88", "172.30.89"];
const linux = process.platform === "linux";

// At the end all data of the project goes, so it has to be its own.
const there = [["ps", "--all", "--filter", `label=com.docker.compose.project=${project}`], ["volume", "ls", "--filter", `label=com.docker.compose.project=${project}`], ["volume", "ls", "--filter", `name=^${project}_data$`]];
if (there.some((args) => execFileSync("docker", [...args, "--quiet"], { encoding: "utf8" }).trim())) {
  console.error(`Docker has something of the project "${project}" already, and this check would delete it. Give it another name.`);
  process.exit(1);
}

const folder = realpathSync(mkdtempSync(join(tmpdir(), "specula-docker-")));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(COMPOSE_.*|DATA_FOLDER|PORT|TZ|PUBLIC_URL|ALLOW_PLAIN_HTTP|FRONT_NET|BOT_NET|SERVER_PORTS|SECRET_KEY|BOT_SECRET|DISCORD_BOT)$/.test(name)));

/** Runs it to its end and gives back what it wrote. */
function run(file, args, { input, may = false, show = false, more = {} } = {}) {
  const { status, stdout, stderr, error } = spawnSync(file, args, { cwd: folder, env: { ...env, ...more }, input, encoding: "utf8", stdio: ["pipe", show ? "inherit" : "pipe", show ? "inherit" : "pipe"], timeout: 15 * 60_000 });
  if (error) throw error;
  if (status !== 0 && !may) throw new Error(`${[file, ...args].join(" ")} ended with ${status}\n${stdout ?? ""}${stderr ?? ""}`);
  return `${stdout ?? ""}${may ? stderr : ""}`.trim();
}
const docker = (...args) => run("docker", args);
const compose = (...args) => docker("compose", ...args);
const start = () => run(process.execPath, ["scripts/docker.mjs"], { show: true });
/** Node code in a service that runs, its JSON. */
const inside = (service, code) => JSON.parse(run("docker", ["compose", "exec", "-T", service, "node", "--input-type=module", "-"], { input: code }));
/** The same as root in a container of its own that sees all data. */
const onData = (...command) => docker("run", "--rm", "--network", "none", "--user", "0", "--volume", `${project}_data:/data`, image, ...command);
const log = () => compose("logs", "--no-log-prefix", "backend");
const say = (what) => console.log(`ok: ${what}`);
async function until(what, is) {
  for (const end = performance.now() + 60_000; ; await sleep(500)) {
    if (await is()) return;
    if (performance.now() > end) throw new Error(`Waited a minute: ${what}`);
  }
}

const ME = `import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
const of = (pid) => readFileSync("/proc/" + pid + "/status", "utf8");
const field = (text, name) => new RegExp("^" + name + ":\\\\s*(\\\\S+)", "m").exec(text)[1];
const processes = readdirSync("/proc").filter((name) => /^\\d+$/.test(name)).map(of).map((text) => ({ user: field(text, "Uid"), can: field(text, "CapBnd"), more: field(text, "NoNewPrivs") }));
const tried = (work) => { try { return work(); } catch (error) { return error.code; } };
const { mode, uid } = statSync("/data");
console.log(JSON.stringify({ processes, usr: tried(() => writeFileSync("/usr/x", "")), docker: tried(() => statSync("/var/run/docker.sock").size), data: [(mode & 0o777).toString(8), uid], secrets: Object.keys(process.env).filter((name) => /SECRET|KEY|TOKEN/.test(name)).sort() }));`;

/** What a container in this network hears from the address, when it says it is this computer. */
const heard = (network, address) =>
  run("docker", ["run", "--rm", "--interactive", "--network", network, image, "node", "--input-type=module", "-"], {
    input: `import { get } from "node:http"; const call = get("http://${address}/api/session", { headers: { host: "localhost:8080" }, timeout: 4000 }, (answer) => { console.log(answer.statusCode); process.exit(); }); call.on("timeout", () => call.destroy()); call.on("error", () => { console.log("nothing"); process.exit(); });`,
  });

function rules() {
  const { services, volumes } = JSON.parse(compose("config", "--format", "json"));
  assert.deepEqual(Object.keys(services).sort(), ["backend", "bot", "docker-helper", "entrance"]);
  assert.deepEqual([services.bot.scale, Object.keys(services.bot.environment).sort(), Object.keys(services.bot.networks), services.bot.volumes], [1, ["BACKEND_URL", "BOT_SECRET"], ["bot"], undefined]);
  for (const [name, one] of Object.entries(services)) {
    const root = name === "docker-helper";
    assert.deepEqual([one.read_only, one.cap_drop, one.security_opt, one.cap_add, one.privileged], [true, ["ALL"], ["no-new-privileges:true"], undefined, undefined], name);
    assert.deepEqual([one.logging, one.init, one.restart], [{ driver: "local", options: { "max-file": "3", "max-size": "10m" } }, true, "unless-stopped"], name);
    assert.equal(one.user, root ? "0:10001" : "10001:10001", name);
    assert.equal(one.network_mode, root ? "none" : undefined, name);
    assert.equal((one.volumes ?? []).some(({ source }) => source.includes("docker.sock")), root, name);
    assert.equal(Object.hasOwn(one.environment, "SECRET_KEY"), name === "backend", name);
    assert.ok(!Object.values(one.environment).includes("0.0.0.0"), name);
    assert.deepEqual((one.ports ?? []).map(({ host_ip }) => host_ip), name === "entrance" ? ["127.0.0.1"] : [], name);
  }
  assert.equal(volumes.data.name, `${project}_data`);
  const inFolder = JSON.parse(run("docker", ["compose", "config", "--format", "json"], { more: { DATA_FOLDER: "./data" } })).volumes.data.driver_opts;
  assert.deepEqual([inFolder.type, inFolder.o, isAbsolute(inFolder.device)], ["none", "bind", true]);
}

async function check() {
  for (const file of execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter((file) => file && existsSync(join(ROOT, file)))) {
    cpSync(join(ROOT, file), join(folder, file));
    // As from a clone made with a strict umask.
    chmodSync(join(folder, file), 0o600);
  }
  const settings = [`COMPOSE_PROJECT_NAME=${project}`, `PORT=${port}`, `FRONT_NET=${front}`, `BOT_NET=${bot}`, ...(linux ? ["DATA_FOLDER=./data"] : [])];
  writeFileSync(join(folder, ".env"), `${settings.join("\n")}\n`);
  const override = `services:\n${["backend", "entrance", "docker-helper", "bot"].map((name) => `  ${name}: { image: "${image}" }\n`).join("")}`;
  writeFileSync(join(folder, "compose.override.yaml"), override);
  const url = `http://127.0.0.1:${port}`;
  const answers = async (path) => (await fetch(url + path).catch(() => null))?.status;

  start();
  await until("the page answers", async () => (await answers("/api/health")) === 200);
  assert.deepEqual([await answers("/"), await answers("/api/session")], [200, 200]);
  assert.match(log(), /^Setup code: \S+\. /m);
  say("it comes up from nothing, the page answers and there is a setup code");
  await until("the backend says how it stands with the helper", () => /^Docker helper: /m.test(log()));
  assert.match(log(), /^Docker helper: reached, with Docker \d/m);
  say("the backend reaches the Docker helper");
  await until("the bot waits for its token", () => /^The bot waits for its token: /m.test(compose("logs", "--no-log-prefix", "bot")));
  say("the bot comes along, reaches the backend and waits for a token");

  const keys = readFileSync(join(folder, ".env"), "utf8");
  if (linux) assert.equal(statSync(join(folder, ".env")).mode & 0o777, 0o600);
  const before = docker("inspect", "--format", "{{.Id}}", `${project}-backend-1`);
  const bots = (...more) => docker("ps", "--quiet", "--no-trunc", "--filter", `label=com.docker.compose.project=${project}`, "--filter", "label=com.docker.compose.service=bot", ...more);
  const firstBot = bots();
  assert.match(firstBot, /^\w+$/);
  start();
  assert.equal(bots("--all"), firstBot);
  assert.equal(readFileSync(join(folder, ".env"), "utf8"), keys);
  assert.equal(docker("inspect", "--format", "{{.Id}}", `${project}-backend-1`), before);
  say("starting again changes no key, and leaves what runs alone");
  const second = spawnSync(process.execPath, [fileURLToPath(import.meta.url), port, project], { env, encoding: "utf8" });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /^Docker has something of the project /);
  assert.equal(docker("inspect", "--format", "{{.Id}} {{.State.Running}}", `${project}-backend-1`), `${before} true`);
  say("this check leaves a project alone that is there already");

  rules();
  say("compose.yaml as Docker reads it");
  for (const service of ["backend", "entrance", "docker-helper", "bot"]) {
    const { processes, usr, docker, data, secrets } = inside(service, ME);
    const root = service === "docker-helper";
    for (const one of processes) assert.deepEqual(one, { user: root ? "0" : "10001", can: "0000000000000000", more: "1" }, service);
    assert.deepEqual([usr, docker], ["EROFS", root ? 0 : "ENOENT"], service);
    assert.deepEqual(secrets, { backend: ["BOT_SECRET", "SECRET_KEY"], bot: ["BOT_SECRET"] }[service] ?? [], service);
    if (service === "backend") assert.deepEqual(data, ["700", 10001]);
  }
  assert.deepEqual(inside("bot", 'import { readdirSync, writeFileSync } from "node:fs"; let wrote = "yes"; try { writeFileSync("/data/x", ""); } catch (error) { wrote = error.code; } console.log(JSON.stringify([readdirSync("/data"), wrote]));'), [[], "EROFS"]);
  if (linux) assert.deepEqual([statSync(join(folder, "data")).uid, statSync(join(folder, "data")).mode & 0o777], [10001, 0o700]);
  say("only the helper is root, nobody has rights beyond that, and the data belongs to 10001");

  /** A start with this in .env, all it wrote. Specula has to be the same and run on. */
  const startWith = async (line) => {
    writeFileSync(join(folder, ".env"), `${keys}${line}`);
    const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/docker.mjs"], { cwd: folder, env, encoding: "utf8" });
    assert.equal(status, 0, stdout + stderr);
    assert.match(stdout, /^Specula runs on /m);
    assert.equal(docker("inspect", "--format", "{{.Id}} {{.State.Running}}", `${project}-backend-1`), `${before} true`);
    assert.equal(await answers("/api/health"), 200);
    return stdout + stderr;
  };
  assert.doesNotMatch(await startWith("DISCORD_BOT=0\n"), /^The Discord bot /m);
  assert.equal(bots("--all"), "");
  say("DISCORD_BOT=0 takes the running bot away and leaves the rest alone");
  assert.doesNotMatch(await startWith("COMPOSE_PROFILES=bot\n"), /^The Discord bot |level=warn|COMPOSE_PROFILES|orphan/im);
  assert.match(bots("--all"), /^\w+$/);
  assert.equal(bots(), bots("--all"));
  say("an old COMPOSE_PROFILES=bot gives one bot and no warning");
  writeFileSync(join(folder, "compose.override.yaml"), override.replace(/(bot: .*) }/, '$1, command: ["node", "-e", "process.exit(1)"] }'));
  assert.match(await startWith(""), /^The Discord bot does not run\. /m);
  writeFileSync(join(folder, "compose.override.yaml"), override);
  say("a broken bot does not keep Specula from starting");

  assert.equal(heard(`${project}_front`, `${front}.3:8080`), "403");
  assert.equal(heard(`${project}_front`, `${front}.4:8080`), "nothing");
  assert.equal(heard(`${project}_bot`, `${bot}.3:8080`), "nothing");
  assert.equal(heard("bridge", `${front}.3:8080`), "nothing");
  // There every container can reach what is open on this computer, whatever Specula does.
  if (!docker("info", "--format", "{{.OperatingSystem}}").includes("Docker Desktop")) assert.equal(heard("bridge", `${front}.4:8080`), "nothing");
  say("another container gets nothing, also when it says it is localhost");

  const sentence = /^Specula cannot write into its data folder .* Repair it with "([^"]+)"/gm;
  const last = () => [...log().matchAll(sentence)].at(-1)?.[1];
  for (const [wrong, repair] of [[["chmod", "500", "/data/backups"], "chmod"], [["chown", "-R", "12345:12345", "/data"], "chown"]]) {
    compose("stop", "entrance", "backend");
    onData(...wrong);
    compose("up", "--detach");
    await until("the backend says that it cannot write", () => last()?.includes(` ${repair} -R `));
    const again = spawnSync(process.execPath, ["scripts/docker.mjs"], { cwd: folder, env, encoding: "utf8" });
    assert.deepEqual([again.status, again.stderr.trimEnd().split("\n").at(-1)], [1, 'Specula did not start. The lines above say why, or "docker compose logs backend".']);
    if (repair === "chown") assert.equal(onData("stat", "-c", "%u", "/data"), "12345");
    const [file, ...args] = last().split(" ");
    run(file, args);
    start();
    await until("the page answers again", async () => (await answers("/api/health")) === 200);
  }
  say("data it cannot write or of someone else stops it, and the command it says repairs it");

  const lastBot = bots();
  assert.match(lastBot, /^\w+$/);
  writeFileSync(join(folder, ".env"), keys.replace(`BOT_NET=${bot}`, `BOT_NET=${otherBot}`));
  start();
  assert.equal(docker("network", "inspect", "--format", "{{(index .IPAM.Config 0).Subnet}}", `${project}_bot`), `${otherBot}.0/24`);
  await until("the page answers in the new network", async () => (await answers("/api/health")) === 200);
  assert.match(bots("--all"), /^\w+$/);
  assert.notEqual(bots("--all"), lastBot);
  say("another BOT_NET makes the network new, with the bot in it");

  await until("the bot is connected again", () => /^The bot waits for its token: /m.test(compose("logs", "--no-log-prefix", "bot")));
  const began = performance.now();
  compose("stop");
  assert.ok(performance.now() - began < 9000, "Docker had to kill something");
  for (const service of ["entrance", "backend", "docker-helper", "bot"]) assert.equal(docker("inspect", "--format", "{{.State.ExitCode}}", `${project}-${service}-1`), "0", service);
  say("everything ends cleanly");

  if (linux) {
    compose("down", "--volumes");
    assert.match(docker("run", "--rm", "--network", "none", "--volume", `${join(folder, "data")}:/data`, image, "ls", "/data"), /^backups\nfaces\n(full-disk-reserve\n)?(full-disk-reserve-2\n)?own-backups\nservers\nspecula\.db\nspecula\.lock$/);
    say("down -v leaves the data in its folder");
  }
}

function cleanUp() {
  run("docker", ["compose", "down", "--volumes", "--timeout", "5"], { may: true });
  // Else only root could delete it.
  if (linux && existsSync(join(folder, "data"))) run("docker", ["run", "--rm", "--network", "none", "--user", "0", "--volume", `${join(folder, "data")}:/data`, image, "chown", "-R", String(process.getuid()), "/data"], { may: true });
  run("docker", ["image", "rm", image], { may: true });
  assert.equal(dirname(folder), realpathSync(tmpdir()));
  rmSync(folder, { recursive: true, force: true });
}

try {
  await check();
} catch (error) {
  console.error(error);
  console.error(run("docker", ["compose", "logs", "--tail", "50"], { may: true }).replace(/(Setup code: )\S+/g, "$1..."));
  process.exitCode = 1;
} finally {
  cleanUp();
}

import { mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { DEFAULT_GAME } from "../../shared/game.ts";
import { RULE_KEYS, RULES } from "../../shared/gameRules.ts";
import { versionRow } from "../../shared/minecraftVersions.ts";
import type { Server } from "../../shared/server.ts";
import { LOG_SETTINGS } from "./logSettings.ts";
import { serverFiles } from "./serverFiles.ts";
import { filledApp } from "./testAccounts.ts";
import { pretend } from "./testHelper.ts";
import { fakeRcon, rconPacket } from "./testRcon.ts";
import { testFolder } from "./testParts.ts";

const QUICK = { again: { first: 5, longest: 20 }, longestLook: 200, watch: { soon: 5, look: 20, rules: 20, longest: 40 } };
const POWER = (action: string, id = "survival") => ["POST", `/api/servers/${id}/${action}`] as const;
const BUSY = [503, { error: "busy" }];
type Docker = ReturnType<typeof pretend>;

/** The filled app with a pretended Docker, whose server answers over a real line with the password of its own file. stuck: world rules that keep their value, mute: it does not answer. */
async function powered({ containers = {}, silent = false, docker: more = {} }: { containers?: Record<string, boolean>; silent?: boolean; docker?: object } = {}) {
  const dataDir = testFolder();
  const file = (name: string, id = "survival") => readFileSync(join(dataDir, "servers", id, name), "utf8");
  const rules = new Map(RULE_KEYS.map((key) => [RULES[key].renamed, "x"]));
  const stuck = new Set<string>();
  const ran: string[] = [];
  const mute = { on: silent };
  const game = await fakeRcon({
    instead(socket, { id, type, text }) {
      if (mute.on) return void socket.destroy(), true;
      if (type === 3) return socket.write(rconPacket(file("server.properties").includes(`rcon.password=${text}\n`) ? id : -1, 2, "")), true;
      ran.push(text);
      const [, name = "", value] = /gamerule (\w+)(?: (\S+))?$/.exec(text) ?? [];
      if (value && !stuck.has(name)) rules.set(name, value);
      return socket.write(rconPacket(id, 0, rules.has(name) ? `Gamerule ${name} is ${value ? "now" : "currently"} set to: ${rules.get(name) === "x" ? "true" : rules.get(name)}` : `No game rule called '${name}' is available`)), true;
    },
  });
  onTestFinished(() => game.close());
  const docker = pretend(containers, "127.0.0.1");
  const said: string[] = [];
  const follow = vi.fn();
  const logs = { follow, stop: vi.fn(), forget: vi.fn(), flush() {}, tail: () => [], close() {} };
  const given = { config: { dataDir }, logs, docker: { ...QUICK, pause: 5, tries: 1, helper: docker.helper, rconPort: game.port, say: (line: string) => void said.push(line), ...more } };
  const all = await filledApp(given);
  const { parts } = all;
  parts.db.exec("UPDATE servers SET port = 25570, loader = '0.20.1', installer = '2.0.1' WHERE id = 'survival'; UPDATE servers SET port = 25571, loader = '0.20.1', installer = '2.0.1' WHERE id = 'creative'; INSERT INTO eula VALUES (1, 'x', 'olivia', 0)");
  for (const id of ["survival", "creative"]) await serverFiles(dataDir, id).create();
  onTestFinished(() => parts.control.close());
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    return page;
  };
  const now = (id = "survival") => parts.db.prepare<[string], [string, number, string | null]>("SELECT state, shouldRun, trouble FROM servers WHERE id = ?").raw().get(id)!;
  return {
    ...all, docker, game, rules, stuck, ran, mute, said, follow, logs, file, dataDir, as, now,
    log: () => parts.db.prepare("SELECT kind, name, details FROM activity WHERE kind <> 'signIn' ORDER BY id").raw().all().map((one) => (one as string[]).filter((part) => part !== "{}").join(" ")),
    until: (state: string, id?: string) => expect.poll(() => now(id)[0], { timeout: 4000 }).toBe(state),
  };
}
const states = (events: object[]) => events.flatMap((event) => ("server" in event && (event.server as Server).id === "survival" ? [[(event.server as Server).state, (event.server as Server).trouble]] : []));
const changes = ({ asked }: Docker) => asked.filter((call) => !/^(state|join|list)/.test(call));
afterEach(() => void vi.useRealTimers());

test("the first start makes the container, writes the files while it stands still, starts it, and is up once its rules are set", async () => {
  const { as, docker, until, now, file, rules, ran, log, follow, parts } = await powered();
  const [page, jonas] = [await as("adam"), await as("jonas")];
  const stream = await jonas.listen();
  docker.says.set("survival", { since: 1234 });
  const go = docker.hold("state");
  expect(await page.call(...POWER("start"))).toEqual([200, { state: "starting" }]);
  // Before Docker said anything.
  expect([now(), docker.asked]).toEqual([["starting", 1, null], ["state survival"]]);
  const goOn = docker.hold("start");
  go();
  await expect.poll(() => docker.asked.at(-1)).toBe("start survival");
  expect(docker.there.get("survival")).toBe(false);
  expect([file("server.properties").includes("max-players=20\n"), file(LOG_SETTINGS).includes("<Configuration")]).toEqual([true, true]);
  const row = versionRow("Fabric", "1.21.11")!;
  expect(docker.made.get("survival")).toEqual({ id: "survival", type: "Fabric", version: "1.21.11", loader: row.loader, installer: row.installer, map: false, memory: 4, cpu: null, port: 25570 });
  expect(rules.get("pvp")).toBe("x");
  goOn();
  await until("online");
  expect([rules.get("command_blocks_work"), ran.length > 20]).toEqual(["false", true]);
  expect([now(), log()]).toEqual([["online", 1, null], ["started adam"]]);
  expect(follow.mock.calls).toEqual([[docker.helper, "survival", 1234]]);
  expect(states(stream.heard())).toEqual([["offline", null], ["starting", null], ["online", null]]);
  expect(docker.asked).toContain("join survival");

  // The next one takes the same container, with a new password.
  const before = file("server.properties");
  await page.call(...POWER("stop"));
  await until("offline");
  docker.asked.length = 0;
  await page.call(...POWER("start"));
  await until("online");
  expect(changes(docker)).toEqual(["start survival"]);
  expect(file("server.properties")).not.toBe(before);
  parts.live.close();
});

test("a container from other values or an older template is made new, also when its network is gone, and half of one too", async () => {
  const { as, docker, until, parts } = await powered();
  const page = await as("adam");
  const again = async () => {
    docker.asked.length = 0;
    await page.call(...POWER("start"));
    await until("online");
    await page.call(...POWER("stop"));
    await until("offline");
    return changes(docker).map((call) => call.split(" ")[0]);
  };
  expect(await again()).toEqual(["create", "start", "stop"]);
  expect(await again()).toEqual(["start", "stop"]);
  parts.db.exec("UPDATE servers SET memory = 6 WHERE id = 'survival'");
  expect(await again()).toEqual(["remove", "create", "start", "stop"]);
  expect(docker.made.get("survival")!.memory).toBe(6);
  docker.says.set("survival", { outdated: true });
  expect(await again()).toEqual(["remove", "create", "start", "stop"]);
  docker.says.set("survival", { wanted: null });
  expect(await again()).toEqual(["remove", "create", "start", "stop"]);
  // state says that there is none, and its name is taken.
  const { state } = docker.helper;
  let first = true;
  docker.helper.state = async (id) => ((await state(id)), first ? ((first = false), null) : state(id));
  expect(await again()).toEqual(["create", "remove", "create", "start", "stop"]);
});

test("a stop that takes 100 seconds is answered at once, shows stopping until Docker says so, and ends clean", async () => {
  const { as, docker, until, now, log, logs } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { stop } = docker.helper;
  docker.helper.stop = async (id) => {
    await new Promise((resolve) => setTimeout(resolve, 100_000));
    await stop(id);
    // The call comes back before the container is gone.
    docker.there.set(id, true);
    setTimeout(() => docker.end(id, 0), 5000);
  };
  expect(await page.call(...POWER("stop"))).toEqual([200, { state: "stopping" }]);
  expect(now()).toEqual(["stopping", 0, null]);
  for (const action of ["start", "stop", "restart"]) expect(await page.call(...POWER(action))).toEqual(BUSY);
  await vi.advanceTimersByTimeAsync(99_999);
  expect(docker.there.get("survival")).toBe(true);
  await vi.advanceTimersByTimeAsync(4000);
  expect(now()[0]).toBe("stopping");
  docker.helper.stop = stop;
  await vi.advanceTimersByTimeAsync(2000);
  vi.useRealTimers();
  await until("offline");
  expect([now(), log()]).toEqual([["offline", 0, null], ["started adam", "stopped adam"]]);
  // Its last lines are still read.
  expect(logs.stop).not.toHaveBeenCalled();
});

test.each([255, 137, 1])("a stop that ends with %i says that the last minutes may be missing, until the next start", async (code) => {
  const { as, docker, until, now, log } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  docker.stops.set("survival", code);
  await page.call(...POWER("stop"));
  await until("offline");
  expect([now(), log().at(-1)]).toEqual([["offline", 0, "unclean"], 'stopped adam {"unclean":true}']);
  await page.call(...POWER("start"));
  expect(now()).toEqual(["starting", 1, null]);
  await until("online");
  await page.call(...POWER("restart"));
  await until("online");
  await expect.poll(() => log().at(-1)).toBe('restarted adam {"unclean":true}');
  expect(now()).toEqual(["online", 1, "unclean"]);
});

test("one that is still getting ready can be stopped, and its exit code 143 is clean then, but not once it was up", async () => {
  const { as, docker, until, now, mute, log } = await powered({ silent: true });
  const page = await as("adam");
  docker.stops.set("survival", 143);
  await page.call(...POWER("start"));
  await expect.poll(() => docker.there.get("survival")).toBe(true);
  for (const action of ["start", "restart"]) expect(await page.call(...POWER(action))).toEqual(BUSY);
  await expect.poll(async () => (await page.call(...POWER("stop")))[0]).toBe(200);
  await until("offline");
  expect([now(), log()]).toEqual([["offline", 0, null], ["stopped adam"]]);
  mute.on = false;
  await page.call(...POWER("start"));
  await until("online");
  await page.call(...POWER("stop"));
  await until("offline");
  expect(now()[2]).toBe("unclean");
});

test("a restart is a stop and then a start, with its wish kept, and never looks off in between", async () => {
  const { as, docker, until, now, log } = await powered();
  const page = await as("adam");
  const stream = await page.listen();
  await page.call(...POWER("start"));
  await until("online");
  docker.asked.length = 0;
  const go = docker.hold("stop");
  expect(await page.call(...POWER("restart"))).toEqual([200, { state: "stopping" }]);
  expect(now()).toEqual(["stopping", 1, null]);
  go();
  await until("online");
  expect(changes(docker)).toEqual(["stop survival", "start survival"]);
  expect(states(stream.heard()).map(([state]) => state)).toEqual(["offline", "starting", "online", "stopping", "starting", "online"]);
  expect(log()).toEqual(["started adam", "restarted adam"]);
  stream.stream.destroy();
});

test("a server that ends by itself is crashed and stays down, one that never came up did not start", async () => {
  const { as, docker, until, now, log, mute, game } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  // With 0, as Minecraft can do it after a crash.
  docker.end("survival", 0);
  await until("crashed");
  expect([now(), log()]).toEqual([["crashed", 0, null], ["started adam", "crashed server"]]);
  mute.on = true;
  await page.call(...POWER("start"));
  await expect.poll(() => docker.there.get("survival")).toBe(true);
  await expect.poll(() => docker.asked.at(-1)).toBe("state survival");
  docker.end("survival", 1);
  await until("crashed");
  expect(log().at(-1)).toBe("startFailed adam");
  // The tries to connect ended with it.
  const [opened, asked] = [game.opened, docker.asked.length];
  await new Promise((resolve) => setTimeout(resolve, 1200));
  expect([game.opened, docker.asked.length]).toEqual([opened, asked]);
  expect(await page.call(...POWER("stop"))).toEqual([200, { state: "offline" }]);
  expect(now()).toEqual(["offline", 0, null]);
});

test.each([
  ["start", "port", undefined, "portTaken"],
  ["create", "refused", "port", "noPort"],
  ["create", "refused", "memory", "failed"],
  ["create", "image", undefined, "failed"],
  ["state", "noHelper", undefined, "noDocker"],
  ["create", "docker", undefined, "noDocker"],
  ["create", "old", undefined, "noDocker"],
] as const)("when %s fails with %s (%s) the server is off and says %s", async (call, problem, field, trouble) => {
  const { as, docker, until, now, log, said, follow } = await powered();
  const page = await as("adam");
  docker.fail(call, problem, field);
  expect(await page.call(...POWER("start"))).toEqual([200, { state: "starting" }]);
  await until("offline");
  expect([now(), log()]).toEqual([["offline", 0, trouble], ["startFailed adam"]]);
  expect(said).toEqual([`Start the server survival: DockerError: Docker helper: ${problem}${field ? ` (${field})` : ""}`]);
  expect(follow).not.toHaveBeenCalled();
  docker.fail(call, null);
  await page.call(...POWER("start"));
  await until("online");
});

test("without a port, without Minecraft's terms, without a helper, or with a link in place of its folder nothing is started", async () => {
  const { as, docker, until, now, parts, dataDir } = await powered();
  const page = await as("adam");
  const tried = async () => {
    await page.call(...POWER("start"));
    await until("offline");
    return now()[2];
  };
  parts.db.exec("UPDATE servers SET port = NULL WHERE id = 'survival'");
  expect(await tried()).toBe("noPort");
  parts.db.exec("UPDATE servers SET port = 25570 WHERE id = 'survival'; DELETE FROM eula");
  expect(await tried()).toBe("failed");
  expect(changes(docker)).toEqual([]);
  parts.db.exec("INSERT INTO eula VALUES (1, 'x', 'olivia', 0)");
  rmSync(join(dataDir, "servers", "survival"), { recursive: true });
  mkdirSync(join(dataDir, "elsewhere"));
  symlinkSync(join(dataDir, "elsewhere"), join(dataDir, "servers", "survival"), "junction");
  expect(await tried()).toBe("failed");
  expect(docker.asked).not.toContain("start survival");

  const without = await powered({ docker: { helper: null } });
  await (await without.as("adam")).call(...POWER("start"));
  await without.until("offline");
  expect(without.now()).toEqual(["offline", 0, "noDocker"]);
});

test("when nobody knows what became of a start or a stop, Docker is asked until it says so", async () => {
  const { as, docker, until, now } = await powered();
  const page = await as("adam");
  const { start, stop } = docker.helper;
  docker.helper.start = async (id) => {
    await start(id);
    docker.fail("state", "noHelper");
    docker.fail("start", "late");
    await start(id);
  };
  await page.call(...POWER("start"));
  await expect.poll(() => docker.asked.filter((call) => call === "state survival").length).toBeGreaterThan(3);
  expect(now()[0]).toBe("starting");
  docker.fail("state", null);
  await until("online");
  docker.helper.stop = async (id) => {
    docker.fail("state", "noHelper");
    await stop(id);
  };
  docker.fail("stop", "noHelper");
  await page.call(...POWER("stop"));
  await expect.poll(() => docker.asked.filter((call) => call === "stop survival").length).toBeGreaterThan(3);
  expect([now()[0], docker.there.get("survival")]).toEqual(["stopping", true]);
  docker.helper.stop = stop;
  docker.fail("stop", null);
  docker.fail("state", null);
  await until("offline");
});

test("a server that Docker cannot stop runs on and says so, and the next end is no crash", async () => {
  const { as, docker, until, now, log } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  docker.fail("stop", "failed");
  await page.call(...POWER("stop"));
  await until("online");
  expect([now(), log()]).toEqual([["online", 0, "notStopped"], ["started adam"]]);
  docker.end("survival", 0);
  await until("offline");
  expect(log().at(-1)).toBe("stopped server");
});

test("two starts at once make one, and a start and a removal never both happen", async () => {
  const { as, docker, until } = await powered();
  const [page, other] = [await as("adam"), await as("olivia")];
  const go = docker.hold("create");
  const both = await Promise.all([page.call(...POWER("start")), other.call(...POWER("start"))]);
  expect(both.map(([status]) => status).sort()).toEqual([200, 503]);
  expect(await page.call("DELETE", "/api/servers/survival")).toEqual(BUSY);
  go();
  await until("online");
  expect(changes(docker)).toEqual(["create survival", "start survival"]);
  expect(await page.call("DELETE", "/api/servers/survival")).toEqual([409, { error: "running" }]);
  // The removal first.
  const goOn = docker.hold("state");
  const gone = page.call("DELETE", "/api/servers/creative");
  await expect.poll(() => docker.asked.at(-1)).toBe("state creative");
  expect(await other.call(...POWER("start", "creative"))).toEqual(BUSY);
  goOn();
  expect(await gone).toEqual([204, ""]);
  expect(await other.call(...POWER("start", "creative"))).toEqual([404, { error: "unknown" }]);
  expect(docker.asked).not.toContain("create creative");
});

test("a server that stood still a moment ago and is removed is not followed any more", async () => {
  const { as, docker, until, now, log, parts, game } = await powered({ docker: { watch: { ...QUICK.watch, look: 60_000 } } });
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  docker.end("survival");
  expect(await page.call("DELETE", "/api/servers/survival")).toEqual([204, ""]);
  await expect.poll(() => game.lines.size).toBe(0);
  game.cut();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect([log().at(-1), now()[0]]).toEqual(["serverRemoved adam", "online"]);
  expect(parts.db.prepare("SELECT count(*) FROM secrets WHERE purpose LIKE 'rcon%'").pluck().get()).toBe(0);
});

test("only who manages that server starts and stops it, and a right taken a moment before counts", async () => {
  const { as, docker, now, fill, parts, until } = await powered();
  await fill.account("nora", { roles: { survival: "admin" } });
  for (const name of ["jonas", "mira"]) {
    const page = await as(name);
    for (const action of ["start", "stop", "restart"]) {
      expect(await page.call(...POWER(action))).toEqual([403, { error: "forbidden" }]);
      expect(await page.call(...POWER(action, "creative"))).toEqual([404, { error: "unknown" }]);
    }
  }
  const nora = await as("nora");
  expect(await nora.call(...POWER("start", "creative"))).toEqual([404, { error: "unknown" }]);
  expect([docker.asked, now()[1]]).toEqual([[], 0]);
  expect(await nora.call(...POWER("start"))).toEqual([200, { state: "starting" }]);
  await until("online");
  parts.db.exec("DELETE FROM roles");
  expect(await nora.call(...POWER("stop"))).toEqual([404, { error: "unknown" }]);
  expect(now()[1]).toBe(1);
});

test("a broken line is opened again and the rules are set again, and rules that do not hold are tried again with one line in the log", async () => {
  const { as, until, rules, stuck, said, game, ran, now } = await powered();
  stuck.add("command_blocks_work");
  await (await as("adam")).call(...POWER("start"));
  await until("online");
  await expect.poll(() => ran.filter((command) => command.endsWith("gamerule command_blocks_work false")).length).toBeGreaterThan(4);
  expect(said).toEqual(["World rules of survival that could not be set: commandBlocks. A command block may still run and change the others. Specula tries again."]);
  stuck.clear();
  await expect.poll(() => rules.get("command_blocks_work")).toBe("false");
  rules.set("pvp", "false");
  game.cut();
  await expect.poll(() => rules.get("pvp"), { timeout: 3000 }).toBe(String(DEFAULT_GAME.pvp));
  expect([now()[0], game.opened]).toEqual(["online", 2]);
});

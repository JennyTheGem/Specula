import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { connect, type AddressInfo } from "node:net";
import { cpus } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { DEFAULT_GAME } from "../../shared/game.ts";
import { versionRow } from "../../shared/minecraftVersions.ts";
import { DockerError } from "./dockerHelper.ts";
import { LOG_SETTINGS } from "./logSettings.ts";
import { serverNow } from "./servers.ts";
import { testParts } from "./testParts.ts";
import { BUSY, changes, FULL, PATIENT, POWER, powered, QUICK, states } from "./testPower.ts";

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

test("new limits of a server that runs wait for its next start, those of one that is off count at once", async () => {
  const { as, docker, until, parts } = await powered();
  const page = await as("adam");
  const save = async (general: object) => expect((await page.call("PATCH", "/api/servers/survival/settings", { general }))[0]).toBe(200);
  const shown = () => {
    const { memory, restartNeeded } = serverNow(parts, "survival");
    return [memory.limit, restartNeeded];
  };
  await save({ memory: 3, cpu: 1 });
  expect(shown()).toEqual([3, false]);
  await page.call(...POWER("start"));
  await until("online");
  expect(docker.made.get("survival")).toMatchObject({ memory: 3, cpu: 1 });
  for (const general of [{ memory: 2 }, { cpu: null }]) {
    await save(general);
    expect(shown()).toEqual([3, true]);
    // Back at what runs is nothing to wait for.
    await save({ memory: 3, cpu: 1 });
    expect(shown()).toEqual([3, false]);
  }
  docker.asked.length = 0;
  await save({ memory: 2, cpu: null });
  expect(changes(docker)).toEqual([]);
  await page.call(...POWER("restart"));
  await expect.poll(() => changes(docker)).toEqual(["stop survival", "remove survival", "create survival", "start survival"]);
  await until("online");
  expect([docker.made.get("survival"), shown()]).toMatchObject([{ memory: 2, cpu: null }, [2, false]]);

  // Saved while the container is being made: it runs with the old ones and says so.
  await page.call(...POWER("stop"));
  await until("offline");
  await save({ memory: 3 });
  const go = docker.hold("create");
  await page.call(...POWER("start"));
  await expect.poll(() => docker.asked.at(-1)).toBe("create survival");
  await save({ memory: 2 });
  go();
  await until("online");
  expect([docker.made.get("survival")!.memory, shown()]).toEqual([3, [3, true]]);
  parts.live.close();
});

test("every limit that is saved while the server runs is told, so that all of them can be added up", async () => {
  const { as, until, parts } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  const live = await (await as("jonas")).listen();
  for (const memory of [2, 3, 4]) await page.call("PATCH", "/api/servers/survival/settings", { general: { memory } });
  const told = () => live.heard().flatMap((event) => (event.type === "server" ? [[event.server.memory.limit, event.server.memory.saved]] : []));
  await vi.waitFor(() => expect(told()).toEqual([[4, 4], [4, 2], [4, 3], [4, 4]]));
  parts.live.close();
});

test("more cores than the machine has by now are cut down to those, and the next start makes nothing new", async () => {
  const { as, docker, until, parts } = await powered();
  parts.db.exec(`UPDATE servers SET cpu = ${cpus().length + 2} WHERE id = 'survival'`);
  const page = await as("adam");
  for (const made of [["create survival", "start survival"], ["stop survival", "start survival"]]) {
    docker.asked.length = 0;
    await page.call(...POWER(made[0].startsWith("stop") ? "restart" : "start"));
    await expect.poll(() => changes(docker)).toEqual(made);
    await until("online");
    expect([docker.made.get("survival")!.cpu, serverNow(parts, "survival").restartNeeded]).toEqual([cpus().length, false]);
  }
  parts.live.close();
});

test.each([["stop", 4, ["offline", 0, "outOfMemory"]], ["restart", 4, ["online", 1, "outOfMemory"]], ["restart", 6, ["online", 1, null]]])("one that runs out of its 4 GB while it saves for a %s, with %i saved for the next start, says so", async (action, memory, end) => {
  const { as, docker, until, now, log, parts } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  parts.db.exec(`UPDATE servers SET memory = ${memory} WHERE id = 'survival'`);
  const go = docker.hold("stop");
  await page.call(...POWER(action));
  await expect.poll(() => docker.asked.at(-1)).toBe("stop survival");
  docker.says.set("survival", { outOfMemory: true });
  docker.stops.set("survival", 255);
  go();
  await until(end[0] as string);
  expect([now(), log()[1]]).toEqual([end, 'stopped adam {"unclean":true}']);
  parts.live.close();
});

test("a container from before there were CPU limits is not made new", async () => {
  const { as, docker, until, parts } = await powered({ containers: { survival: false } });
  docker.made.set("survival", { id: "survival", type: "Fabric", version: "1.21.11", loader: "0.20.1", installer: "2.0.1", map: false, memory: 4, cpu: null, port: 25570 });
  await (await as("adam")).call(...POWER("start"));
  await until("online");
  expect(changes(docker)).toEqual(["start survival"]);
  parts.live.close();
});

test.each(["remove", "create"])("a helper that is silent in %s for its whole time leaves the server off, and the next start goes on from there", async (call) => {
  const { as, docker, until, now, log, parts } = await powered({ containers: call === "remove" ? { survival: false } : {} });
  const page = await as("adam");
  const go = docker.hold(call);
  await page.call(...POWER("start"));
  await expect.poll(() => docker.asked.at(-1)).toBe(`${call} survival`);
  for (const action of ["start", "stop", "restart"]) expect(await page.call(...POWER(action))).toEqual(BUSY);
  expect(now()).toEqual(["starting", 1, null]);
  docker.fail(call, "late");
  go();
  await until("offline");
  expect([now(), log(), docker.asked.includes("start survival")]).toEqual([["offline", 0, "noDocker"], ["startFailed adam"], false]);
  docker.fail(call, null);
  await page.call(...POWER("start"));
  await until("online");
  expect(docker.made.get("survival")!.port).toBe(25570);
  parts.live.close();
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
  await expect.poll(() => log().slice(-2)).toEqual(['stopped adam {"unclean":true}', "restarted adam"]);
  expect(now()).toEqual(["online", 1, "unclean"]);
  // Also when it does not come up again.
  docker.fail("start", "port");
  await page.call(...POWER("restart"));
  await until("offline");
  expect([now(), log().slice(-2)]).toEqual([["offline", 0, "portTaken"], ['stopped adam {"unclean":true}', "startFailed adam"]]);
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

test("with the switch off a server that ends by itself is crashed and stays down, one that never came up did not start", async () => {
  const { as, docker, until, now, log, mute, game, parts } = await powered();
  parts.db.exec("UPDATE servers SET restartAfterCrash = 0");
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
});

test("a stop of one that is off hides nothing of how it ended, and only keeps one off that would come back", async () => {
  const { as, docker, until, now, log, parts } = await powered();
  const page = await as("adam");
  const since = () => parts.db.prepare("SELECT stateSince FROM servers WHERE id = 'survival'").pluck().get();
  parts.db.exec("UPDATE servers SET restartAfterCrash = 0");
  await page.call(...POWER("start"));
  await until("online");
  docker.end("survival", 1);
  await until("crashed");
  const [before, entries] = [[now(), since()], log()];
  expect(await page.call(...POWER("stop"))).toEqual([200, { state: "crashed" }]);
  expect([[now(), since()], log()]).toEqual([before, entries]);
  parts.db.exec("UPDATE servers SET state = 'offline', shouldRun = 1, trouble = 'noDocker', stateSince = 5 WHERE id = 'survival'");
  expect(await page.call(...POWER("stop"))).toEqual([200, { state: "offline" }]);
  expect([now(), since(), log()]).toEqual([["offline", 0, "noDocker"], 5, [...entries, "stopped adam"]]);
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

test("a start of which nobody knows is asked for again and followed when it comes late, or ends with a stop", async () => {
  const { as, docker, until, now, log } = await powered();
  const page = await as("adam");
  const { start } = docker.helper;
  docker.helper.start = async (id) => {
    docker.asked.push("start");
    if (docker.asked.filter((call) => call === "start").length > 1) return start(id);
    throw new DockerError("noHelper");
  };
  await page.call(...POWER("start"));
  await until("online");
  expect([now(), log()]).toEqual([["online", 1, null], ["started adam"]]);
  await page.call(...POWER("stop"));
  await until("offline");
  docker.asked.length = 0;
  // Docker gets to it only after the last one.
  docker.helper.start = async (id) => {
    docker.asked.push("start");
    throw (docker.asked.filter((call) => call === "start").length === 3 && docker.there.set(id, true), new DockerError("docker"));
  };
  const { state } = docker.helper;
  docker.helper.state = async (id) => ({ ...(await state(id))!, running: docker.asked.includes("stop survival") && docker.there.get(id)! });
  await page.call(...POWER("start"));
  await until("offline");
  expect([now(), docker.there.get("survival"), changes(docker)]).toEqual([["offline", 0, "noDocker"], false, ["start", "start", "start", "stop survival"]]);
});

test("a start of which nobody knows and that Docker cannot stop is followed", async () => {
  const { as, docker, now, log } = await powered();
  const page = await as("adam");
  docker.helper.start = async () => {
    docker.asked.push("start");
    throw new DockerError("docker");
  };
  docker.helper.stop = async (id) => {
    docker.there.set(id, true);
    throw new DockerError("failed");
  };
  await page.call(...POWER("start"));
  await expect.poll(() => now()[0]).not.toBe("starting");
  expect([now()[0], docker.there.get("survival"), log()]).toEqual(["online", true, ["started adam"]]);
});

test.each(["stop", "restart"])("a %s whose end could not be written goes on as soon as that works", async (action) => {
  const { as, docker, until, log, parts, now } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  const go = docker.hold("stop");
  await page.call(...POWER(action));
  await expect.poll(() => docker.asked.at(-1)).toBe("stop survival");
  parts.db.exec(FULL);
  go();
  await new Promise((resolve) => setTimeout(resolve, 100));
  parts.db.exec("DROP TRIGGER isFull");
  await until(action === "stop" ? "offline" : "online");
  await expect.poll(() => log().at(-1)).toBe(action === "stop" ? "stopped adam" : "restarted adam");
  expect(now()[2]).toBe(null);
});

test("a start that failed while nothing could be written ends as soon as that works", async () => {
  const { as, docker, until, log, parts, now } = await powered();
  const page = await as("adam");
  const go = docker.hold("create");
  docker.fail("create", "failed");
  await page.call(...POWER("start"));
  await expect.poll(() => docker.asked.at(-1)).toBe("create survival");
  parts.db.exec(FULL);
  go();
  await new Promise((resolve) => setTimeout(resolve, 100));
  parts.db.exec("DROP TRIGGER isFull");
  await until("offline");
  expect([now(), log()]).toEqual([["offline", 0, "failed"], ["startFailed adam"]]);
});

test("an end that could not be written is written as soon as that works", async () => {
  const { as, docker, until, now, log, parts, said } = await powered();
  await (await as("adam")).call(...POWER("start"));
  await until("online");
  parts.db.exec(FULL);
  docker.end("survival", 1);
  await expect.poll(() => said).toEqual(["Watch survival: SqliteError: disk full"]);
  parts.db.exec("DROP TRIGGER isFull");
  await until("crashed");
  expect([now(), log()]).toEqual([["crashed", 1, null], ["started adam", "crashed server"]]);
});

test("one whose end could not be written and that someone stops then is not followed any more", async () => {
  const { as, docker, until, log, parts, said } = await powered({ docker: { watch: { ...QUICK.watch, look: 200 } } });
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  parts.db.exec(FULL);
  docker.end("survival", 0);
  await expect.poll(() => said.length).toBe(1);
  parts.db.exec("DROP TRIGGER isFull");
  await page.call(...POWER("stop"));
  await until("offline");
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(log()).toEqual(["started adam", "stopped adam"]);
});

test("a server that ends while Specula waits for an open call to end has not crashed", async () => {
  const { as, app, docker, until, now } = await powered();
  await (await as("adam")).call(...POWER("start"));
  await until("online");
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as AddressInfo;
  const call = connect(port, "127.0.0.1").on("error", () => {});
  call.write(`POST /api/session HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nx-specula: 1\r\ncontent-type: application/json\r\ncontent-length: 50\r\n\r\n{`);
  await new Promise((resolve) => setTimeout(resolve, 50));
  let over = false;
  const closing = app.close().then(() => (over = true));
  await new Promise((resolve) => setTimeout(resolve, 20));
  docker.end("survival", 143);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect([over, now()]).toEqual([false, ["online", 1, null]]);
  call.destroy();
  await closing;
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
  const before = docker.asked.length;
  const goOn = docker.hold("state");
  const gone = page.call("DELETE", "/api/servers/creative");
  // Not the last one: survival is watched and asks on.
  await expect.poll(() => docker.asked.slice(before)).toContain("state creative");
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
  docker.asked.length = 0;
  // After the gate, right before the change.
  const { change } = parts.sessions;
  for (const action of ["stop", "restart"]) {
    parts.db.exec("INSERT OR IGNORE INTO roles SELECT id, 'survival', 'admin' FROM accounts WHERE name = 'nora'");
    vi.spyOn(parts.sessions, "change").mockImplementationOnce((work) => (parts.db.exec("DELETE FROM roles"), change(work)));
    expect(await nora.call(...POWER(action))).toEqual([404, { error: "unknown" }]);
  }
  expect([now(), changes(docker)]).toEqual([["online", 1, null], []]);
});

test("a save on a running server sets its world rules at once, and says so when something waits for a restart", async () => {
  const { as, until, rules, parts } = await powered();
  const page = await as("adam");
  const stream = await page.listen();
  const last = () => stream.heard().flatMap((event) => (event.type === "server" ? [[event.server.restartNeeded, event.server.maxPlayers]] : [])).at(-1);
  const save = async (changes: object) => expect((await page.call("PATCH", "/api/servers/survival/settings", changes))[0]).toBe(200);
  await save({ game: { maxPlayers: 9 } });
  await page.call(...POWER("start"));
  await until("online");
  expect(last()).toEqual([false, 9]);
  await save({ game: { pvp: false }, rules: { keepInventory: true } });
  await expect.poll(() => [rules.get("pvp"), rules.get("keep_inventory")]).toEqual(["false", "true"]);
  expect(last()).toEqual([false, 9]);
  await save({ game: { maxPlayers: 30 } });
  // It runs with the old one, a restart takes the new one.
  await expect.poll(last).toEqual([true, 9]);
  await save({ game: { maxPlayers: 9 } });
  await expect.poll(last).toEqual([false, 9]);
  await save({ game: { maxPlayers: 30 } });
  await page.call(...POWER("restart"));
  await expect.poll(() => parts.db.prepare("SELECT state FROM servers WHERE id = 'survival'").pluck().get()).toBe("starting");
  await expect.poll(last).toEqual([false, 30]);
  await until("online");
  expect(last()).toEqual([false, 30]);
  // Another version alone waits too.
  parts.db.exec("UPDATE servers SET version = '1.21.10' WHERE id = 'survival'");
  expect(serverNow(parts, "survival").restartNeeded).toBe(true);
  // Before 1.21.9 they are lines of the file.
  await page.call(...POWER("stop"));
  await until("offline");
  parts.db.exec("UPDATE servers SET version = '1.21.8' WHERE id = 'survival'");
  await page.call(...POWER("start"));
  await until("online");
  await save({ game: { pvp: true } });
  await expect.poll(last).toEqual([true, 30]);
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
  await expect.poll(() => rules.get("pvp")).toBe(String(DEFAULT_GAME.pvp));
  expect([now()[0], game.opened]).toEqual(["online", 2]);
});

test("many saves at once do not hold up the last one", async () => {
  const { as, until, rules, ran, pause } = await powered({ docker: { watch: { ...QUICK.watch, rules: 60_000, longest: 60_000 } } });
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  ran.length = 0;
  pause.ms = 5;
  for (let i = 0; i < 25; i++) await page.call("PATCH", "/api/servers/survival/settings", { game: { pvp: i % 2 === 0 }, rules: { sleepPercent: i } });
  await page.call("PATCH", "/api/servers/survival/settings", { game: { pvp: false } });
  await expect.poll(() => [rules.get("pvp"), rules.get("players_sleeping_percentage")]).toEqual(["false", "24"]);
  await expect.poll(() => ran.length).toBeGreaterThan(50);
  // Two runs, and not one for each save.
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(ran.length).toBeLessThan(200);
});

test("a server whose line breaks is looked at right away", async () => {
  const { as, docker, until, game } = await powered({ docker: { watch: { ...QUICK.watch, look: 60_000 } } });
  await (await as("adam")).call(...POWER("start"));
  await until("online");
  docker.end("survival", 1);
  game.cut();
  await until("crashed");
});

test("when Specula ends between the stop and the start of a restart, the server runs after its next start", async () => {
  const { as, docker, until, now, again, log } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  const go = docker.hold("stop");
  await page.call(...POWER("restart"));
  await expect.poll(() => docker.asked.at(-1)).toBe("stop survival");
  const next = await again();
  go();
  await expect.poll(() => docker.there.get("survival")).toBe(false);
  // The old one does nothing any more.
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect([now(), changes(docker)]).toEqual([["stopping", 1, null], []]);
  await next.control.begin();
  await until("online");
  expect([now(), changes(docker)]).toEqual([["online", 1, null], ["stop survival", "start survival"]]);
  expect(log()).toEqual(["started adam", "restarted server"]);
});

test("a restart after a stop that Docker refused wants it to run again", async () => {
  const { as, docker, until, now, log, again } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  docker.fail("stop", "failed");
  await page.call(...POWER("stop"));
  await until("online");
  docker.fail("stop", null);
  await page.call(...POWER("restart"));
  await expect.poll(() => log().at(-1)).toBe("restarted adam");
  expect(now()).toEqual(["online", 1, null]);
  await (await again()).control.begin();
  await until("online");
  expect(changes(docker)).toEqual([]);
});

test.each([0, 137])("a restart whose container is still saving when Specula starts again is finished, also when it ends with %i", async (code) => {
  const { as, docker, until, now, again, log, follow } = await powered();
  const page = await as("adam");
  docker.says.set("survival", { since: 777 });
  await page.call(...POWER("start"));
  await until("online");
  docker.stops.set("survival", code);
  docker.hold("stop");
  await page.call(...POWER("restart"));
  await expect.poll(() => docker.asked.at(-1)).toBe("stop survival");
  const next = await again();
  follow.mockClear();
  const go = docker.hold("stop");
  await next.control.begin();
  await expect.poll(() => docker.asked.at(-1)).toBe("stop survival");
  // Its last lines are read too.
  expect([now(), docker.there.get("survival"), follow.mock.calls]).toEqual([["stopping", 1, null], true, [[docker.helper, "survival", 777]]]);
  go();
  await until("online");
  expect([now(), log()]).toEqual([["online", 1, code ? "unclean" : null], ["started adam", ...(code ? ['stopped server {"unclean":true}'] : []), "restarted server"]]);
});

test("a start that Specula ends in the middle of goes on at its next start", async () => {
  const { as, docker, until, now, again, log } = await powered();
  const go = docker.hold("create");
  await (await as("adam")).call(...POWER("start"));
  await expect.poll(() => docker.asked.at(-1)).toBe("create survival");
  const next = await again();
  go();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect([now(), changes(docker), log()]).toEqual([["starting", 1, null], [], []]);
  await next.control.begin();
  await until("online");
  expect([now(), log()]).toEqual([["online", 1, null], ["started server"]]);
});

test("half a container is not made again once Specula ends", async () => {
  const { as, docker, again } = await powered({ containers: { survival: false } });
  const { state } = docker.helper;
  docker.helper.state = async (id) => (await state(id), null);
  const go = docker.hold("remove");
  await (await as("adam")).call(...POWER("start"));
  await expect.poll(() => docker.asked.at(-1)).toBe("remove survival");
  await again();
  go();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(docker.asked).toEqual([]);
});

test.each([["runs", true], ["stands still", false]] as const)("when Docker is slow to tell about one that %s, Specula waits for it", async (_, running) => {
  const { docker, until, now, again, parts, log } = await powered({ containers: { survival: running } });
  parts.db.exec("UPDATE servers SET shouldRun = 1, state = 'online' WHERE id = 'survival'");
  docker.fail("state survival", "late");
  void (await again()).control.begin();
  await expect.poll(() => docker.asked.filter((call) => call === "state survival").length).toBeGreaterThan(3);
  expect([now(), log()]).toEqual([["starting", 1, null], []]);
  docker.fail("state survival", null);
  await until("online");
  expect([now(), docker.asked.includes("start survival")]).toEqual([["online", 1, null], !running]);
});

test("one that runs is followed also when Docker answers once and then not for a while", async () => {
  const { docker, until, now, again, parts, log } = await powered({ containers: { survival: true } });
  parts.db.exec("UPDATE servers SET shouldRun = 1, state = 'online' WHERE id = 'survival'");
  const { state } = docker.helper;
  let looks = 0;
  docker.helper.state = async (id) => {
    if (++looks === 2) throw new DockerError("late");
    return state(id);
  };
  void (await again()).control.begin();
  await until("online");
  expect([now(), log(), changes(docker)]).toEqual([["online", 1, null], [], []]);
});

test.each([["runs", true], ["stands still", false]] as const)("one that %s and that Docker tells nothing about keeps no other one from coming back", async (_, running) => {
  const { docker, until, now, again, parts } = await powered({ containers: { survival: running, creative: false } });
  parts.db.exec("UPDATE servers SET shouldRun = 1, state = 'online'");
  docker.fail("state survival", "failed");
  void (await again()).control.begin();
  await until("online", "creative");
  expect(now()).toEqual(["starting", 1, null]);
});

test("one that someone stops while Docker does not answer stays off", async () => {
  const { docker, until, now, again, parts, ids } = await powered({ containers: { survival: true } });
  parts.db.exec("UPDATE servers SET shouldRun = 1, state = 'online' WHERE id = 'survival'");
  docker.fail("state survival", "late");
  const next = await again();
  void next.control.begin();
  await expect.poll(() => docker.asked.filter((call) => call === "state survival").length).toBeGreaterThan(2);
  expect(next.control.power("survival", "stop", () => ({ id: ids.adam, name: "adam" }) as never)).toBe("stopping");
  docker.fail("state survival", null);
  await until("offline");
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect([now(), docker.there.get("survival"), docker.asked.includes("start survival")]).toEqual([["offline", 0, null], false, false]);
});

test("a stop that someone finished is not finished again", async () => {
  const { docker, until, again, parts, ids, log } = await powered({ containers: { survival: true }, docker: { again: { first: 5, longest: 300 } } });
  parts.db.exec("UPDATE servers SET shouldRun = 0, state = 'stopping' WHERE id = 'survival'");
  docker.fail("state survival", "late");
  const next = await again();
  void next.control.begin();
  await new Promise((resolve) => setTimeout(resolve, 170));
  expect(next.control.power("survival", "stop", () => ({ id: ids.adam, name: "adam" }) as never)).toBe("stopping");
  docker.fail("state survival", null);
  await until("offline");
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(log()).toEqual(["stopped adam"]);
});

test("a database that is full when Specula starts ends nothing, and what runs is followed", async () => {
  const { as, docker, until, again, parts, said } = await powered();
  await (await as("adam")).call(...POWER("start"));
  await until("online");
  parts.db.exec(FULL);
  await (await again()).control.begin();
  expect(said).toContain("Write the state of the server survival: SqliteError: disk full");
  parts.db.exec("DROP TRIGGER isFull");
  docker.end("survival", 1);
  await until("crashed");
});

test("one that was stopped stays off, and a stop that broke off is finished", async () => {
  const { as, docker, until, now, again, log } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  const go = docker.hold("stop");
  await page.call(...POWER("stop"));
  const next = await again();
  docker.fail("stop", "late");
  go();
  docker.fail("stop", null);
  await next.control.begin();
  await until("offline");
  expect([now(), docker.there.get("survival"), log().at(-1)]).toEqual([["offline", 0, null], false, "stopped server"]);
  docker.asked.length = 0;
  await (await again()).control.begin();
  expect([now()[0], docker.asked.filter((call) => call.includes("survival"))]).toEqual(["offline", []]);
});

test("a stop that Docker finished while Specula was off still tells how it ended", async () => {
  const { as, docker, until, now, again } = await powered();
  const page = await as("adam");
  await page.call(...POWER("start"));
  await until("online");
  docker.hold("stop");
  await page.call(...POWER("stop"));
  const next = await again();
  docker.hold("stop")();
  docker.end("survival", 137);
  await next.control.begin();
  await until("offline");
  expect(now()).toEqual(["offline", 0, "unclean"]);
});

test("servers that run are followed again without a start, with their log, their line and their rules", async () => {
  const { as, docker, until, now, again, log, rules, follow, parts } = await powered();
  docker.says.set("survival", { since: 777 });
  await (await as("adam")).call(...POWER("start"));
  await until("online");
  follow.mockClear();
  const next = await again();
  rules.set("pvp", "false");
  const ranWith = () => parts.db.prepare("SELECT ranWith FROM servers WHERE id = 'survival'").pluck().get();
  const ran = ranWith();
  const begun = next.control.begin();
  expect(now()[0]).toBe("starting");
  await begun;
  // Else nothing would say that a save waits for a restart.
  expect([typeof ran, ranWith()]).toEqual(["string", ran]);
  await until("online");
  expect([changes(docker), follow.mock.calls, rules.get("pvp"), log()]).toEqual([[], [[docker.helper, "survival", 777]], "true", ["started adam"]]);
  expect(docker.asked).toContain("join survival");
  // Since when it runs, and not since when Specula does.
  expect(parts.db.prepare("SELECT stateSince FROM servers WHERE id = 'survival'").pluck().get()).toBe(777);
  docker.end("survival");
  await until("crashed");
});

test("after a restart of the machine every server that should run starts, one after the other, also when the first does not", async () => {
  const { docker, now, again, parts, log, said } = await powered({ containers: { survival: false, creative: false }, docker: PATIENT });
  parts.db.exec("UPDATE servers SET shouldRun = 1, state = 'online'");
  docker.fail("start survival", "port");
  const next = await again();
  const go = docker.hold("start");
  const begun = next.control.begin();
  await expect.poll(() => docker.asked).toContain("start survival");
  await new Promise((resolve) => setTimeout(resolve, 50));
  // It waits for its turn.
  expect([now("creative"), docker.asked.includes("state creative")]).toEqual([["starting", 1, null], false]);
  go();
  await begun;
  expect([now(), now("creative")]).toEqual([["offline", 0, "portTaken"], ["online", 1, null]]);
  expect([log(), said.slice(1)]).toEqual([["startFailed server", "started server"], ["Start the server survival: DockerError: Docker helper: port"]]);
});

test("one that hangs holds the next one up only for a while, and one that nobody could start for lack of Docker is tried at the next start", async () => {
  // Long enough that a slow start of the first one does not use it up, and still given up soon.
  const { docker, now, again, parts, mute, until } = await powered({ silent: true, docker: { comeBack: { ...QUICK.comeBack, most: 400 } } });
  parts.db.exec("UPDATE servers SET shouldRun = 1");
  docker.fail("create creative", "docker");
  const begun = (await again()).control.begin();
  await expect.poll(() => docker.there.get("survival")).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 80));
  // Started, but not up yet.
  expect(docker.asked).not.toContain("state creative");
  await begun;
  expect([now(), now("creative")]).toEqual([["starting", 1, null], ["offline", 1, "noDocker"]]);
  docker.fail("create creative", null);
  mute.on = false;
  await (await again()).control.begin();
  await until("online");
  await until("online", "creative");
});

test("one that runs but whose password is gone is up, so that it can be stopped, and one line says so", async () => {
  const { as, docker, until, again, parts, said } = await powered();
  await (await as("adam")).call(...POWER("start"));
  await until("online");
  const next = await again();
  parts.db.exec("DELETE FROM secrets WHERE purpose LIKE 'rcon%'");
  await next.control.begin();
  await until("online");
  await expect.poll(() => docker.asked.filter((call) => call === "state survival").length).toBeGreaterThan(4);
  expect(said.filter((line) => line.includes("password"))).toEqual(["The RCON password of survival is gone, so Specula cannot talk to it. Stop it and start it again."]);
});

test("without a helper nothing that ran is shown as running, and who should run is not forgotten", async () => {
  const { now, parts, given } = await powered();
  parts.db.exec("UPDATE servers SET shouldRun = 1, state = 'online'");
  await testParts({ ...given, db: parts.db, docker: { ...given.docker, helper: null } }).control.begin();
  expect(now()).toEqual(["offline", 1, null]);
});

test("a server someone stops while it waits for its turn stays off", async () => {
  const { docker, now, again, parts, ids } = await powered({ containers: { survival: false, creative: false }, docker: PATIENT });
  parts.db.exec("UPDATE servers SET shouldRun = 1, state = 'online'");
  const next = await again();
  const go = docker.hold("start");
  const begun = next.control.begin();
  await expect.poll(() => docker.asked).toContain("start survival");
  expect(next.control.power("creative", "stop", () => ({ id: ids.adam, name: "adam" }) as never)).toBe("stopping");
  go();
  await begun;
  expect([now()[0], now("creative"), docker.asked.includes("start creative")]).toEqual(["online", ["offline", 0, null], false]);
});

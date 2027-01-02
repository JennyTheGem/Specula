import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { buildApp } from "./app.ts";
import { createDisk, type DiskOptions } from "./disk.ts";
import { RESERVE } from "./reserve.ts";
import { BUSY, changes, FULL, POWER, powered } from "./testPower.ts";
import { browser } from "./testAccounts.ts";
import { testFolder } from "./testParts.ts";

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const CHAT = ['tellraw @a {"text":"This server stops now because its disk is nearly full."}', 'tellraw @a {"text":"Dieser Server stoppt jetzt, weil seine Festplatte fast voll ist."}'];
const noRoom = (missing: number) => [409, { error: "noRoom", missing }];
const nap = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
const CRASH = { waits: [200, 200, 200], calm: 60_000 };

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));

/** The filled app on a disk with a made up free space and a reserve of 1 MB. saved: state, shouldRun and trouble. */
async function onDisk({ free = 4 * GB, disk: options = {}, docker: more = {}, ...given }: { free?: number; disk?: DiskOptions } & Omit<NonNullable<Parameters<typeof powered>[0]>, "disk"> = {}) {
  const folder = testFolder();
  const space = { free, looks: 0 };
  const says = () => ({ type: 0, bsize: 4096, blocks: 1e9, bfree: 9e8, bavail: Math.floor(space.free / 4096), files: 0, ffree: 0 });
  const open = (now: DiskOptions = {}) => {
    const disk = createDisk(folder, { every: 5, size: MB, look: async () => (space.looks++, says()), lookNow: says, ...options, ...now });
    onTestFinished(disk.close);
    return disk;
  };
  const disk = open();
  const all = await powered({ ...given, disk, docker: { crash: CRASH, ...more } });
  const reserve = () => existsSync(join(folder, RESERVE));
  disk.begin();
  await disk.looked();
  if (free > 2 * GB) await expect.poll(reserve).toBe(true);
  const page = await all.as("adam");
  return {
    ...all, disk, page, reserve, openDisk: open,
    async set(free: number) {
      const { looks } = space;
      space.free = free;
      await expect.poll(() => space.looks, { interval: 2 }).toBeGreaterThan(looks + 2);
    },
    async online(...ids: string[]) {
      for (const id of ids) {
        expect((await page.call(...POWER("start", id)))[0]).toBe(200);
        await all.until("online", id);
      }
    },
    /** Every stop sees whether the reserve is there when Docker is asked, and when it is done. */
    seen() {
      const seen: string[] = [];
      const { stop } = all.docker.helper;
      all.docker.helper.stop = async (id) => {
        seen.push(`${id} begins ${reserve()}`);
        await stop(id).finally(() => seen.push(`${id} ends ${reserve()}`));
      };
      return seen;
    },
  };
}
const entries = (log: string[]) => log.filter((line) => !/^started adam/.test(line));

test("under 1 GB every server stops after a word in the chat, and none starts until 2 GB are free", async () => {
  const { page, online, set, until, now, log, ran, docker, reserve } = await onDisk();
  await online("survival", "creative");
  const { stop } = docker.helper;
  const told: string[][] = [];
  docker.helper.stop = (id) => (told.push(ran.filter((line) => line.startsWith("tellraw"))), stop(id));
  await set(1.1 * GB);
  await nap();
  expect([now(), now("creative")]).toEqual([["online", 1, null], ["online", 1, null]]);
  await set(0.9 * GB);
  for (const id of ["survival", "creative"]) await until("offline", id);
  expect([now(), now("creative")]).toEqual([["offline", 0, null], ["offline", 0, null]]);
  expect(entries(log())).toEqual(["diskStopped server", "diskStopped server"]);
  // Both hear it in both languages, before Docker is asked.
  expect(told.at(-1)!.sort()).toEqual([...CHAT, ...CHAT].sort());
  expect(reserve()).toBe(true);
  const asked = changes(docker).length;
  for (const [free, missing] of [[0.9 * GB, 2 * GB - Math.floor((0.9 * GB) / 4096) * 4096], [1.5 * GB, 0.5 * GB]]) {
    await set(free);
    for (const action of ["start", "restart"]) expect([free, action, ...(await page.call(...POWER(action)))]).toEqual([free, action, ...noRoom(missing)]);
    expect(await page.call(...POWER("stop"))).toEqual([200, { state: "offline" }]);
  }
  await set(2.5 * GB);
  await nap();
  expect([now(), changes(docker).length, entries(log()).length]).toEqual([["offline", 0, null], asked, 2]);
  await online("survival");
});

test("the console says why it stops, also of one that is still starting, and not when it stays on", async () => {
  for (const silent of [false, true]) {
    const { page, docker, set, until, logs, online } = await onDisk({ silent, docker: { room: { answer: 200, read: 200 } } });
    const write = vi.spyOn(logs, "write");
    const lines = () => write.mock.calls as unknown[][];
    if (silent) {
      await page.call(...POWER("start"));
      await expect.poll(() => docker.there.get("survival")).toBe(true);
    } else {
      await online("survival", "creative");
      await set(0.9 * GB);
      expect((await page.call("PUT", "/api/servers/creative/stopOnLowDisk", { on: false }))[0]).toBe(204);
    }
    await set(0.9 * GB);
    await until("offline");
    await nap();
    expect(lines()).toEqual([["survival", "This server stops now because its disk is nearly full.", "Specula", "warn"]]);
  }
});

test("who may not start a server hears nothing of the disk", async () => {
  const { as, page } = await onDisk({ free: 0.9 * GB });
  for (const name of ["mira", "jonas"]) expect(await (await as(name)).call(...POWER("start"))).toEqual([403, { error: "forbidden" }]);
  expect((await page.call(...POWER("start")))[1]).toMatchObject({ error: "noRoom" });
});

test("an admin of one server does not hear how much is missing, that tells what is free on the whole disk", async () => {
  const { as, page, fill, online, set } = await onDisk();
  await fill.account("sasha", { roles: { survival: "admin" } });
  const sasha = await as("sasha");
  expect((await page.call("PUT", "/api/servers/survival/stopOnLowDisk", { on: false }))[0]).toBe(204);
  const both = async () => {
    for (const action of ["start", "restart"]) {
      expect([action, ...(await sasha.call(...POWER(action)))]).toEqual([action, 409, { error: "noRoom" }]);
      expect(await page.call(...POWER(action))).toEqual([409, { error: "noRoom", missing: expect.any(Number) }]);
    }
  };
  await set(0.9 * GB);
  await both();
  await set(4 * GB);
  await online("survival");
  await set(0.9 * GB);
  // One that runs on, too.
  expect(await sasha.call(...POWER("restart"))).toEqual([409, { error: "noRoom" }]);
});

test("a server that is still starting stops too, without a word", async () => {
  const { page, set, until, log, now, docker, mute } = await onDisk({ silent: true });
  await page.call(...POWER("start"));
  await expect.poll(() => docker.there.get("survival")).toBe(true);
  await set(0.9 * GB);
  await until("offline");
  expect([now(), log(), docker.there.get("survival"), mute.on]).toEqual([["offline", 0, null], ["diskStopped server"], false, true]);
});

test("one that Docker is starting right then is stopped after it, and one that is only made is not started at all", async () => {
  const one = await onDisk();
  let go = one.docker.hold("start");
  await one.page.call(...POWER("start"));
  await expect.poll(() => one.docker.asked).toContain("start survival");
  await one.set(0.9 * GB);
  go();
  await one.until("offline");
  expect([one.docker.there.get("survival"), one.now(), one.log()]).toEqual([false, ["offline", 0, null], ["diskStopped server"]]);

  const other = await onDisk();
  go = other.docker.hold("create");
  await other.page.call(...POWER("start"));
  await expect.poll(() => other.docker.asked).toContain("create survival");
  await other.set(0.9 * GB);
  go();
  await other.until("offline");
  await nap();
  expect([changes(other.docker), other.now(), other.log()]).toEqual([["create survival"], ["offline", 0, null], ["diskKeptOff server"]]);
});

test("a restart that was under way ends with the server off", async () => {
  const { page, online, set, until, docker, log, now } = await onDisk();
  await online("survival");
  const go = docker.hold("stop");
  await page.call(...POWER("restart"));
  await set(0.9 * GB);
  go();
  await until("offline");
  await nap();
  expect([now(), entries(log()), docker.asked.filter((call) => call === "start survival").length]).toEqual([["offline", 0, null], ["diskKeptOff server"], 1]);
});

test("after a crash no try starts it, also not once there is room again", async () => {
  const { online, set, until, docker, log, now, page } = await onDisk();
  await online("survival");
  docker.end("survival", 1);
  await until("crashed");
  await set(0.9 * GB);
  await expect.poll(() => log().at(-1)).toBe("diskKeptOff server");
  expect(now()).toEqual(["crashed", 0, null]);
  await set(2.5 * GB);
  await nap(300);
  expect([now(), entries(log()), changes(docker)]).toEqual([["crashed", 0, null], ["crashed server", "diskKeptOff server"], ["create survival", "start survival"]]);
  expect((await page.call(...POWER("start")))[0]).toBe(200);
  await until("online");
});

test("one that ran out of memory still says so when the disk keeps it off", async () => {
  const { online, set, until, docker, log, now } = await onDisk();
  await online("survival");
  docker.end("survival", 137, true);
  await until("crashed");
  await set(0.9 * GB);
  await expect.poll(() => log().at(-1)).toBe("diskKeptOff server");
  expect(now()).toEqual(["crashed", 0, "outOfMemory"]);
});

test("one that came back after it ran out of memory still says so when it stops for the disk, and no longer once someone pressed Stop", async () => {
  for (const how of ["stop", "nothing can be written", "Specula starts again"]) {
    const { online, set, until, docker, log, now, parts, disk, page, again } = await onDisk();
    await online("survival");
    docker.end("survival", 137, true);
    await until("crashed");
    await until("online");
    expect(now()).toEqual(["online", 1, "outOfMemory"]);
    const go = docker.hold("stop");
    if (how === "nothing can be written") parts.db.exec(FULL);
    await set(0.9 * GB);
    await expect.poll(() => docker.asked).toContain("stop survival");
    if (how === "Specula starts again") {
      const next = await again();
      disk.close();
      void next.control.begin();
    }
    go();
    await expect.poll(() => docker.there.get("survival")).toBe(false);
    if (how === "nothing can be written") parts.db.exec("DROP TRIGGER isFull");
    await until("offline");
    expect([how, now(), log().at(-1)]).toEqual([how, ["offline", 0, "outOfMemory"], how === "Specula starts again" ? "stopped server" : "diskStopped server"]);
    if (how !== "stop") continue;

    await set(4 * GB);
    docker.says.delete("survival");
    await online("survival");
    docker.end("survival", 137, true);
    await until("crashed");
    await until("online");
    await page.call(...POWER("stop"));
    await until("offline");
    expect(now()).toEqual(["offline", 0, null]);
  }
});

test("whoever turns its switch off while the players read keeps it on, and room again does too", async () => {
  for (const rescue of ["switch", "room"]) {
    const { page, online, set, until, ran, now, log, docker } = await onDisk({ docker: { room: { answer: 200, read: 400 } } });
    await online("survival", "creative");
    await set(0.9 * GB);
    await expect.poll(() => ran.filter((line) => CHAT.includes(line)).length).toBe(4);
    if (rescue === "room") await set(2.5 * GB);
    else {
      expect((await page.call("PUT", "/api/servers/survival/stopOnLowDisk", { on: false }))[0]).toBe(204);
      await until("offline", "creative");
    }
    await nap(500);
    expect([rescue, now(), now("creative")[0], docker.asked.includes("stop survival"), entries(log()).includes("diskStopped server")]).toEqual([rescue, ["online", 1, null], rescue === "room" ? "online" : "offline", false, rescue === "switch"]);
    // Nothing holds it.
    expect((await page.call(...POWER("stop")))[1]).toEqual({ state: "stopping" });
    await until("offline");
  }
});

test("a start of Specula brings none back, and stops one that ran on", async () => {
  const { parts, set, docker, log, again, now, until, openDisk } = await onDisk({ containers: { survival: false, creative: true } });
  parts.db.exec("UPDATE servers SET shouldRun = 1");
  await set(0.9 * GB);
  parts.disk.close();
  const disk = openDisk();
  const next = await again({ disk });
  disk.begin();
  void next.control.begin();
  for (const id of ["survival", "creative"]) {
    await until("offline", id);
    await expect.poll(() => now(id)[1]).toBe(0);
  }
  await nap();
  expect([changes(docker), log()]).toEqual([["stop creative"], ["diskKeptOff server", "diskStopped server"]]);
});

test("a start of Specula waits for the first look at the disk", async () => {
  const { parts, docker, again, openDisk } = await onDisk({ containers: { survival: false } });
  parts.db.exec("UPDATE servers SET shouldRun = 1 WHERE id = 'survival'");
  parts.disk.close();
  const disk = openDisk({ look: () => new Promise(() => {}), patience: 150 });
  const next = await again({ disk });
  disk.begin();
  void next.control.begin();
  await nap(80);
  expect(docker.asked).toEqual([]);
  // One that never answers holds up nothing for good.
  await expect.poll(() => docker.asked).toContain("start survival");
});

test("on a full disk all stop first, then the reserve goes, and a start is refused", async () => {
  const { online, set, seen, reserve, until, now, log, page } = await onDisk();
  await online("survival", "creative");
  const all = seen();
  await set(40 * MB);
  await expect.poll(reserve).toBe(false);
  expect(all.sort()).toEqual(["creative begins true", "creative ends true", "survival begins true", "survival ends true"]);
  for (const id of ["survival", "creative"]) await until("offline", id);
  expect([now(), entries(log())]).toEqual([["offline", 0, null], ["diskStopped server", "diskStopped server"]]);
  expect((await page.call(...POWER("start")))[1]).toMatchObject({ error: "noRoom" });
});

test("a write that fails stops all, although nothing about it can be written, and that follows with the room", async () => {
  const { online, set, seen, reserve, until, now, log, parts, disk, docker } = await onDisk();
  await online("survival", "creative");
  const all = seen();
  parts.db.exec(FULL);
  await set(MB);
  disk.failed(Object.assign(new Error("no room"), { code: "SQLITE_FULL" }));
  await expect.poll(reserve).toBe(false);
  expect([all.filter((line) => line.endsWith("false")), docker.there.get("survival"), docker.there.get("creative")]).toEqual([[], false, false]);
  expect([now(), entries(log())]).toEqual([["online", 1, null], []]);
  parts.db.exec("DROP TRIGGER isFull");
  for (const id of ["survival", "creative"]) await until("offline", id);
  expect([now(), now("creative"), entries(log())]).toEqual([["offline", 0, null], ["offline", 0, null], ["diskStopped server", "diskStopped server"]]);
});

test("a start that finds no room for its files counts as a full disk too", async () => {
  const { page, online, set, docker, until, log } = await onDisk();
  await online("creative");
  await set(1.5 * GB);
  docker.helper.create = () => Promise.reject(Object.assign(new Error("no room"), { code: "ENOSPC" }));
  await page.call(...POWER("start"));
  await until("offline", "creative");
  await until("offline");
  expect([log().includes("startFailed adam"), log().includes("diskStopped server")]).toEqual([true, true]);
});

test("a start that finds no room in its own folder alone stops no other server", async () => {
  // No look comes that would set it back at once.
  const { page, online, docker, now, log, disk, reserve } = await onDisk({ disk: { every: 60_000 } });
  await online("creative");
  docker.helper.create = () => Promise.reject(Object.assign(new Error("no room"), { code: "ENOSPC" }));
  for (let i = 1; i < 3; i++) {
    await page.call(...POWER("start"));
    await expect.poll(() => log().filter((line) => line === "startFailed adam").length).toBe(i);
    await nap();
    expect([now(), now("creative"), disk.level(), reserve()]).toEqual([["offline", 0, "failed"], ["online", 1, null], "low", true]);
  }
  expect([docker.asked.includes("stop creative"), log().includes("diskStopped server")]).toEqual([false, false]);
});

test("someone's own stop is waited for, also when its end cannot be written", async () => {
  const { online, set, page, reserve, parts, docker } = await onDisk({ disk: { longest: 60_000 } });
  await online("survival");
  const go = docker.hold("stop");
  await page.call(...POWER("stop"));
  await set(40 * MB);
  expect(reserve()).toBe(true);
  parts.db.exec(FULL);
  go();
  await expect.poll(reserve).toBe(false);
  parts.db.exec("DROP TRIGGER isFull");
});

test("Docker that does not answer holds the reserve only until the limit, and the server stops once it does", async () => {
  const { online, set, reserve, docker, until, now } = await onDisk({ disk: { longest: 250 } });
  await online("survival");
  for (const call of ["stop", "state"]) docker.fail(call, "late");
  await set(40 * MB);
  await nap(50);
  expect(reserve()).toBe(true);
  await expect.poll(reserve).toBe(false);
  expect(now()).toEqual(["stopping", 0, null]);
  for (const call of ["stop", "state"]) docker.fail(call, null);
  await until("offline");
});

test("one that does not end in time does not keep the others or the reserve", async () => {
  const { online, set, reserve, docker, until } = await onDisk({ disk: { longest: 250 } });
  await online("survival", "creative");
  const { stop } = docker.helper;
  let go = () => {};
  docker.helper.stop = async (id) => {
    if (id === "survival") await new Promise<void>((resolve) => (go = resolve));
    await stop(id);
  };
  await set(40 * MB);
  await until("offline", "creative");
  expect(reserve()).toBe(true);
  await expect.poll(reserve).toBe(false);
  go();
  await until("offline");
});

test("one that Docker refuses to stop says so and is left alone, the reserve goes", async () => {
  const { online, set, reserve, docker, now } = await onDisk({ disk: { longest: 60_000 } });
  await online("survival");
  docker.fail("stop", "running" as never);
  await set(40 * MB);
  await expect.poll(reserve).toBe(false);
  await expect.poll(() => now()).toEqual(["online", 0, "notStopped"]);
  await nap();
  expect(docker.asked.filter((call) => call === "stop survival")).toHaveLength(1);
});

test("one that Docker refused to stop is asked again with the next change, also while it stays full", async () => {
  for (const [first, next, level] of [[0.9 * GB, 0.7 * GB, "stop"], [40 * MB, 300 * MB, "full"]] as const) {
    const { online, set, docker, until, now, log, disk } = await onDisk();
    await online("survival");
    docker.fail("stop", "failed" as never);
    await set(first);
    await expect.poll(() => now()).toEqual(["online", 0, "notStopped"]);
    docker.fail("stop", null);
    await set(next);
    await until("offline");
    expect([disk.level(), now(), entries(log())]).toEqual([level, ["offline", 0, null], ["diskStopped server"]]);
  }
});

test("with room again in the middle the stop goes on and the reserve stays", async () => {
  const { online, set, reserve, docker, until, page } = await onDisk();
  await online("survival");
  const go = docker.hold("stop");
  await set(40 * MB);
  await expect.poll(() => docker.asked).toContain("stop survival");
  await set(4 * GB);
  expect(await page.call(...POWER("start"))).toEqual(BUSY);
  go();
  await until("offline");
  await nap();
  expect(reserve()).toBe(true);
});

test("Specula that ends in the middle goes on with the stop at its next start", async () => {
  const { online, set, docker, log, again, until, now, disk, parts, reserve } = await onDisk();
  await online("survival");
  docker.hold("stop");
  await set(0.9 * GB);
  await expect.poll(() => docker.asked).toContain("stop survival");
  const next = await again();
  disk.close();
  docker.hold("stop")();
  void next.control.begin();
  await until("offline");
  expect([now(), entries(log()), reserve()]).toEqual([["offline", 0, null], ["stopped server"], true]);
  expect(parts.db.prepare("SELECT count(*) FROM activity WHERE kind = 'diskKeptOff'").pluck().get()).toBe(0);
});

test("a new server needs half a GB and 2 GB more, and leaves nothing when it is refused", async () => {
  const { page, set, dataDir, parts } = await onDisk();
  const count = () => parts.db.prepare("SELECT count(*) FROM servers").pluck().get();
  const add = (name: string) => page.call("POST", "/api/servers", { name, type: "Paper", version: "1.21.11", memory: 2 });
  const before = count();
  await set(2.5 * GB - 4096);
  expect(await add("Sky Block")).toEqual(noRoom(4096));
  await set(0.9 * GB);
  expect((await add("Sky Block"))[1]).toMatchObject({ error: "noRoom" });
  expect([count(), existsSync(join(dataDir, "servers", "sky-block"))]).toEqual([before, false]);
  await set(2.5 * GB);
  expect(await add("Sky Block")).toEqual([204, ""]);
});

test("an image that has to be loaded needs 1.5 GB and 2 GB more, and no server stops for one that does not fit", async () => {
  const { page, as, fill, online, set, docker, log, now, until, parts } = await onDisk();
  await fill.account("sasha", { roles: { survival: "admin" } });
  const sasha = await as("sasha");
  parts.db.exec("UPDATE servers SET type = 'Paper', version = '1.21.11', loader = '133', installer = NULL WHERE id = 'survival'");
  await set(3.5 * GB - 4096);
  // It is there.
  await online("survival");
  docker.images.delete(21);
  for (const action of ["start", "restart"]) {
    expect(await page.call(...POWER(action))).toEqual(noRoom(4096));
    expect(await sasha.call(...POWER(action))).toEqual([409, { error: "noRoom" }]);
  }
  expect(await sasha.call("POST", "/api/servers/survival/command", { command: "restart" })).toEqual([409, { error: "noRoom" }]);
  expect([now(), changes(docker), log()]).toEqual([["online", 1, null], ["create survival", "start survival"], ["started adam"]]);
  await page.call(...POWER("stop"));
  await until("offline");
  // For another Java, and with enough room.
  docker.images.add(21).delete(25);
  await online("survival");
  docker.images.delete(21);
  await set(3.5 * GB);
  expect(await page.call(...POWER("restart"))).toEqual([200, { state: "stopping" }]);
  await until("online");
});

test("a start by itself loads no image that does not fit, and a Docker that says nothing keeps nobody from trying", async () => {
  const { parts, docker, again, until, log, now, set } = await onDisk({ free: 3 * GB });
  parts.db.exec("UPDATE servers SET shouldRun = 1 WHERE id = 'survival'");
  docker.images.clear();
  const next = await again({ disk: parts.disk });
  void next.control.begin();
  await expect.poll(log).toEqual(["diskKeptOff server"]);
  expect([changes(docker), now()]).toEqual([[], ["offline", 0, null]]);
  const page = browser(buildApp(next));
  await page.signIn("adam");
  docker.fail("list", "docker");
  expect(await page.call(...POWER("start"))).toEqual([200, { state: "starting" }]);
  await until("offline");
  expect([changes(docker), now(), log()]).toEqual([[], ["offline", 0, "noDocker"], ["diskKeptOff server", "startFailed adam"]]);
  docker.fail("list", null);
  await set(4 * GB);
  expect((await page.call(...POWER("start")))[0]).toBe(200);
  await until("online");
});

test("all servers share the disk, so an admin of only this one sees its switch and may not turn it", async () => {
  const { as, page, fill, log, parts } = await onDisk();
  const SWITCH = ["PUT", "/api/servers/survival/stopOnLowDisk", { on: false }] as const;
  const FORBIDDEN = [403, { error: "forbidden" }];
  const saved = () => parts.db.prepare("SELECT stopOnLowDisk FROM servers WHERE id = 'survival'").pluck().get();
  await fill.account("sasha", { roles: { survival: "admin" } });
  const sasha = await as("sasha");
  expect([await sasha.call(...SWITCH), saved(), log()]).toEqual([FORBIDDEN, 1, []]);
  expect([(await sasha.call("PUT", "/api/servers/survival/restartAfterCrash", { on: false }))[0], log()]).toEqual([204, ['crashRestart sasha {"on":false}']]);
  // Between the gate and the change.
  const { change } = parts.sessions;
  const adminOfThisOne = (on: boolean) => parts.db.exec(`UPDATE accounts SET admin = ${Number(!on)} WHERE name = 'adam'; ${on ? "INSERT INTO roles (account, server, role) SELECT id, 'survival', 'admin' FROM accounts WHERE name = 'adam'" : "DELETE FROM roles WHERE account = (SELECT id FROM accounts WHERE name = 'adam')"}`);
  vi.spyOn(parts.sessions, "change").mockImplementationOnce((work) => (adminOfThisOne(true), change(work)));
  expect([await page.call(...SWITCH), saved(), log().length]).toEqual([FORBIDDEN, 1, 1]);
  adminOfThisOne(false);
  expect([await page.call(...SWITCH), saved(), log().slice(1)]).toEqual([[204, ""], 0, ['diskStop adam {"on":false}']]);
  const shown = (await sasha.listen()).heard().flatMap((event) => ("servers" in event ? (event.servers as { id: string; stopOnLowDisk: boolean }[]) : "server" in event ? [event.server as { id: string; stopOnLowDisk: boolean }] : []));
  expect(shown.find(({ id }) => id === "survival")?.stopOnLowDisk).toBe(false);
});

test("with its switch off a server runs on under 1 GB and stops only when the disk is full, and nobody else may turn it", async () => {
  const { page, as, online, set, until, now, log, parts } = await onDisk();
  const SWITCH = ["PUT", "/api/servers/survival/stopOnLowDisk"] as const;
  const jonas = await as("jonas");
  const [hers, his] = [await page.listen(), await jonas.listen()];
  for (const name of ["mira", "jonas"]) expect(await (await as(name)).call(...SWITCH, { on: false })).toEqual([403, { error: "forbidden" }]);
  for (const wrong of [{}, { on: "no" }, { on: 0 }, { on: false, more: 1 }]) expect(await page.call(...SWITCH, wrong)).toEqual([400, { error: "invalid" }]);
  expect(await page.call("PUT", "/api/servers/old/stopOnLowDisk", { on: false })).toEqual([404, { error: "unknown" }]);
  for (const on of [false, false]) expect(await page.call(...SWITCH, { on })).toEqual([204, ""]);
  const shown = (heard: object[]) => heard.flatMap((event) => ("server" in event && (event.server as { id: string }).id === "survival" ? [(event.server as { stopOnLowDisk: boolean }).stopOnLowDisk] : []));
  expect([log(), shown(hers.heard()), shown(his.heard())]).toEqual([['diskStop adam {"on":false}'], [true, false], [true, true]]);
  await online("survival", "creative");
  await set(0.9 * GB);
  await until("offline", "creative");
  await nap();
  expect(now()).toEqual(["online", 1, null]);
  // It starts again no more than the others.
  expect((await page.call(...POWER("restart")))[1]).toMatchObject({ error: "noRoom" });
  await set(40 * MB);
  await until("offline");
  expect(entries(log()).slice(1)).toEqual(["diskStopped server", "diskStopped server"]);

  await set(4 * GB);
  await online("survival");
  await set(0.9 * GB);
  await nap();
  expect(now()[0]).toBe("online");
  // On counts at once.
  expect((await page.call(...SWITCH, { on: true }))[0]).toBe(204);
  await until("offline");
  parts.live.close();
});

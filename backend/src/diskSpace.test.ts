import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import type { DiskSpace } from "../../shared/server.ts";
import type { Disk, DiskChange } from "./disk.ts";
import { createSpace } from "./diskSpace.ts";
import { filledApp } from "./testAccounts.ts";
import { testFolder, testParts } from "./testParts.ts";

const GB = 1024 ** 3;

/** A disk that says what the test wants. */
function madeUp(free: number | null = 4 * GB, level: DiskChange["level"] = "low") {
  const state = { free, level };
  const listeners: ((change: DiskChange) => void)[] = [];
  const disk: Disk = { level: () => state.level, isShort: () => false, beforeFull() {}, looked: async () => {}, free: () => state.free, fits: () => ({ fits: true }), onChange: (listener) => void listeners.push(listener), failed() {}, begin() {}, close() {} };
  const turn = (level: DiskChange["level"], free: number, before: DiskChange["before"] = state.level) => {
    Object.assign(state, { level, free });
    for (const listener of listeners) listener({ level, before });
  };
  return { disk, state, turn };
}

test("only overall admins hear of the disk: at the start, with each change while it is short, and when it has room again", async () => {
  const { disk, turn } = madeUp();
  const { open } = await filledApp({ disk });
  const pages = [];
  for (const who of ["olivia", "adam", "mira", "jonas"]) {
    const page = open();
    await page.signIn(who);
    pages.push(await page.listen());
  }
  turn("stop", GB / 2);
  turn("fine", 9 * GB);
  turn("fine", 8 * GB);
  await new Promise((resolve) => setImmediate(resolve));
  const heard = pages.map((page) => page.heard().flatMap((event) => (event.type === "disk" ? [`${event.disk.level} ${event.disk.free / GB}`] : [])));
  expect(heard).toEqual([["low 4", "stop 0.5", "fine 9"], ["low 4", "stop 0.5", "fine 9"], [], []]);
});

test("while nobody knows the free space nothing is told", async () => {
  const { disk } = madeUp(null);
  const { open, parts } = await filledApp({ disk });
  const page = open();
  await page.signIn("adam");
  const { heard } = await page.listen();
  await parts.space.count();
  expect(heard().filter(({ type }) => type === "disk")).toEqual([]);
});

test("whoever asks gets the sizes of each server and its backups with the live data, not of a removed one", async () => {
  const { disk } = madeUp();
  const dataDir = testFolder();
  const { open, parts } = await filledApp({ disk, config: { dataDir } });
  for (const [folder, id, size] of [["servers", "survival", 200_000], ["backups", "survival", 900_000], ["servers", "old", 500_000]] as const) {
    mkdirSync(join(dataDir, folder, id), { recursive: true });
    writeFileSync(join(dataDir, folder, id, "file"), Buffer.alloc(size, "x"));
  }
  const page = open();
  await page.signIn("adam");
  const { heard } = await page.listen();
  const disks = () => heard().flatMap((event) => (event.type === "disk" ? [event.disk] : []));
  expect(disks().map(({ servers }) => servers)).toEqual([[]]);
  expect((await page.send("POST", "/api/disk/count")).statusCode).toBe(204);
  await expect.poll(disks).toHaveLength(2);
  const [survival, creative, ...others] = disks()[1].servers;
  expect([survival.id, creative, others]).toEqual(["survival", { id: "creative", world: 0, backups: 0 }, []]);
  expect([survival.world, survival.backups].map((size) => Math.floor(size / 100_000))).toEqual([2, 9]);
  // Removed since it was counted.
  parts.db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
  expect(parts.space.now()!.servers.map(({ id }) => id)).toEqual(["creative"]);
});

/** Counting that the test holds on to. */
function slow(every?: number) {
  const parts = testParts();
  for (const id of ["a", "b"]) parts.db.prepare("INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES (?, ?, 'Fabric', '1.21.11', 4, 0)").run(id, id);
  const sent: DiskSpace[] = [];
  const running: { folder: string; signal: AbortSignal; done: (bytes: number) => void; fail: (error: Error) => void }[] = [];
  let begun = 0;
  const size = (folder: string, signal: AbortSignal) => new Promise<number>((done, fail) => (signal.throwIfAborted(), begun++, running.push({ folder, signal, done, fail })));
  const space = createSpace({ ...parts, disk: madeUp().disk, send: (event) => event.type === "disk" && sent.push(event.disk) }, { every, size });
  onTestFinished(space.close);
  return { space, sent, running, begun: () => begun, parts };
}
const next = () => new Promise((resolve) => setImmediate(resolve));

test("one folder at a time, and who asks meanwhile gets the same count", async () => {
  const { space, sent, running, begun } = slow();
  const counts = [space.count(), space.count()];
  for (let i = 1; i <= 4; i++) {
    await next();
    expect([begun(), running.length]).toEqual([i, 1]);
    running.pop()!.done(i);
  }
  await Promise.all(counts);
  expect(sent).toEqual([{ level: "low", free: 4 * GB, servers: [{ id: "a", world: 1, backups: 2 }, { id: "b", world: 3, backups: 4 }] }]);
});

test("a count that fails keeps the sizes from before, and the next one works", async () => {
  const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
  onTestFinished(() => warned.mockRestore());
  const { space, sent, running, begun } = slow();
  const broken = space.count();
  await next();
  running.pop()!.fail(new Error("disk"));
  await broken;
  expect([sent, warned.mock.calls.map(([error]) => `${error}`)]).toEqual([[], ["Error: disk"]]);
  void space.count();
  await next();
  expect(begun()).toBe(2);
});

test("it counts at the start and again after a while, and ends with Specula", async () => {
  const { space, sent, running, begun, parts } = slow(20);
  space.begin();
  await next();
  expect(begun()).toBe(1);
  for (let i = 0; i < 4; i++) {
    running.pop()!.done(0);
    await next();
  }
  await expect.poll(begun).toBe(5);
  space.close();
  expect(running[0].signal.aborted).toBe(true);
  parts.db.close();
  running.pop()!.done(0);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect([begun(), sent.length]).toEqual([5, 1]);
});

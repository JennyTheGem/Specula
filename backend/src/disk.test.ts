import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { buildApp } from "./app.ts";
import { createSessions } from "./auth/sessions.ts";
import { buildDoor } from "./bot/door.ts";
import type { Db } from "./db.ts";
import { createDisk, levelOf, LIMITS, makeRoom, withRoom, type DiskOptions } from "./disk.ts";
import { dropReserve, makeReserve, RESERVE, RESERVE_FILE } from "./reserve.ts";
import { BOT_SECRET, testFolder, testParts } from "./testParts.ts";

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const full = (code = "ENOSPC") => Object.assign(new Error("no room"), { code });
/** What statfs says. bfree is what root may use, and never counts. */
const says = (free: number, files = 0, ffree = 0) => ({ type: 0, bsize: 4096, blocks: 1e9, bfree: 9e8, bavail: Math.floor(free / 4096), files, ffree });

let said: unknown[][];
beforeEach(() => {
  said = [];
  vi.spyOn(console, "error").mockImplementation((...line) => void said.push(line));
});
afterEach(() => void vi.restoreAllMocks());

/** A disk with a made up free space that looks every 5 ms, and a reserve of 3 MB. */
function small(free: number, options: DiskOptions = {}) {
  const folder = testFolder();
  const state = { free, looks: 0 };
  const disk = createDisk(folder, { every: 5, size: 3 * MB, look: async () => (state.looks++, says(state.free)), lookNow: () => says(state.free), ...options });
  onTestFinished(disk.close);
  const heard: string[] = [];
  disk.onChange(({ level, before }) => heard.push(`${before} ${level}`));
  const reserve = join(folder, RESERVE);
  const size = () => statSync(reserve, { throwIfNoEntry: false })?.size;
  /** Two whole looks from now on. */
  const looked = async () => {
    const from = state.looks;
    await expect.poll(() => state.looks, { interval: 2 }).toBeGreaterThan(from + 2);
  };
  /** Until the reserve is whole and written, its second file comes last. One that is still being written goes at once. */
  const made = () => expect.poll(() => existsSync(join(folder, RESERVE_FILE))).toBe(true);
  return { folder, state, disk, heard, reserve, size, looked, made };
}

test("each level begins under its limit and ends only past the next higher one", () => {
  const walk = (...all: number[]) => all.reduce<string[]>((levels, free) => [...levels, levelOf({ free, files: Infinity }, (levels.at(-1) ?? "fine") as "fine")], []);
  expect(walk(5 * GB, 5 * GB - 1, 1 * GB, GB - 1, 1.5 * GB, 2 * GB - 1, 2 * GB, 1.5 * GB)).toEqual(["fine", "low", "low", "stop", "stop", "stop", "low", "low"]);
  expect(walk(50 * MB, 50 * MB - 1, 100 * MB, GB - 1, GB, 2 * GB - 1, 5 * GB)).toEqual(["stop", "full", "full", "full", "stop", "stop", "fine"]);
});

test("too few free files count as under 1 GB, and end at twice as many", () => {
  const files = (count: number, before: "fine" | "stop") => levelOf({ free: 50 * GB, files: count }, before);
  expect([files(100_000, "fine"), files(99_999, "fine"), files(199_999, "stop"), files(200_000, "stop")]).toEqual(["fine", "stop", "stop", "fine"]);
});

test("a disk without a limit for files has enough of them, one with a limit counts", async () => {
  for (const [files, ffree, level] of [[0, 0, "fine"], [5e6, 10, "stop"]] as const) {
    const { disk } = small(0, { look: async () => says(50 * GB, files, ffree) });
    disk.begin();
    await expect.poll(disk.free).toBe(50 * GB);
    expect(disk.level()).toBe(level);
  }
});

test("the free space is what Specula may use, other parts hear of each level once", async () => {
  const { disk, state, heard, looked } = small(6 * GB);
  expect([disk.level(), disk.free(), disk.fits(1e15)]).toEqual(["fine", null, { fits: true }]);
  disk.begin();
  await looked();
  expect(disk.free()).toBe(6 * GB);
  for (const free of [4 * GB, 0.9 * GB, 1.5 * GB, 2.5 * GB]) {
    state.free = free;
    await looked();
  }
  expect(heard).toEqual(["null fine", "fine low", "low stop", "stop stop", "stop low"]);
});

test("what is new has to leave 2 GB, else it says how much is missing", async () => {
  const { disk, state, looked } = small(2.5 * GB);
  disk.begin();
  await looked();
  expect([disk.fits(0.5 * GB), disk.fits(0.5 * GB + 1), disk.fits(GB)]).toEqual([{ fits: true }, { fits: false, missing: 1 }, { fits: false, missing: 0.5 * GB }]);
  expect(disk.fits(NaN).fits).toBe(false);
  state.free = 0.5 * GB;
  await looked();
  expect(disk.fits(0)).toEqual({ fits: false, missing: 1.5 * GB });
});

test("a look that fails changes nothing and is said once", async () => {
  const { disk, state, heard, looked } = small(4 * GB, {
    look: async () => {
      if (++state.looks > 1) throw full("EIO");
      return says(4 * GB);
    },
  });
  disk.begin();
  await looked();
  expect([disk.level(), disk.free(), heard]).toEqual(["low", 4 * GB, ["null low"]]);
  expect(said.map(([line]) => line)).toEqual(["The free space of the data folder cannot be read:"]);
});

test("a disk that says nothing about its size changes nothing either", async () => {
  const { disk, state, looked } = small(0, { look: async () => (state.looks++, { ...says(0), blocks: 0 }) });
  disk.begin();
  await looked();
  expect([disk.level(), disk.free(), said.length]).toEqual(["fine", null, 1]);
});

test("a look that never answers is said once, and no second one begins", async () => {
  const { disk, state } = small(0, { patience: 10, look: () => (state.looks++, new Promise(() => {})) });
  disk.begin();
  await expect.poll(() => said.length).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect([state.looks, said, disk.level()]).toEqual([1, [["The free space of the data folder cannot be read: no answer."]], "fine"]);
});

test("the reserve is random, goes at once when the disk is full, and comes back once 2 GB are free", async () => {
  const { disk, state, reserve, size, looked } = small(3 * GB);
  disk.begin();
  await expect.poll(size).toBe(3 * MB);
  await looked();
  const bytes = readFileSync(reserve);
  expect(new Set([0, 1, 2].map((i) => bytes.toString("hex", i * MB, i * MB + 64))).size).toBe(3);
  expect(bytes.includes(Buffer.alloc(64))).toBe(false);
  if (process.platform !== "win32") expect(statSync(reserve).mode & 0o777).toBe(0o600);
  state.free = 49 * MB;
  await expect.poll(size).toBeUndefined();
  expect(said).toEqual([[expect.stringMatching(/^The disk .+ is full\./)]]);
  // Its own room is enough for nothing.
  for (const free of [99 * MB, 1.5 * GB, 2 * GB, 2 * GB + 3 * MB - 4096]) {
    state.free = free;
    await looked();
    expect([free, size()]).toEqual([free, undefined]);
  }
  state.free = 2 * GB + 3 * MB;
  await expect.poll(size).toBe(3 * MB);
});

test("it is not made when that would bring the disk under 5 GB", async () => {
  const { disk, state, size, looked } = small(5 * GB + MB);
  disk.begin();
  await looked();
  await looked();
  expect(size()).toBeUndefined();
  state.free = 5 * GB - 4096;
  await expect.poll(size).toBe(3 * MB);
});

test("a half made one is made again, a young one can be on its way in another Specula", async () => {
  const { disk, reserve, size, looked } = small(3 * GB);
  writeFileSync(reserve, "half");
  disk.begin();
  await looked();
  await looked();
  expect(size()).toBe(4);
  const before = new Date(Date.now() - 61_000);
  utimesSync(reserve, before, before);
  await expect.poll(size).toBe(3 * MB);
});

test("a whole one stays as it is", async () => {
  const folder = testFolder();
  const all = () => makeReserve(folder, new AbortController().signal, MB);
  await all();
  const { mtimeMs } = statSync(join(folder, RESERVE));
  await all();
  expect(statSync(join(folder, RESERVE)).mtimeMs).toBe(mtimeMs);
});

test("without its second file the reserve stays whole, and is not written again and again", async () => {
  const folder = testFolder();
  mkdirSync(join(folder, RESERVE_FILE));
  const make = () => makeReserve(folder, new AbortController().signal, MB);
  // Windows opens a folder for that, Linux does not.
  await make().catch(() => {});
  const { size, mtimeMs } = statSync(join(folder, RESERVE));
  await make().catch(() => {});
  expect([size, statSync(join(folder, RESERVE)).mtimeMs]).toEqual([MB, mtimeMs]);
});

test("two at the same time leave one whole file", async () => {
  const folder = testFolder();
  const make = () => makeReserve(folder, new AbortController().signal, 3 * MB);
  const ends = await Promise.allSettled([make(), make()]);
  expect(ends.map(({ status }) => status)).toContain("fulfilled");
  expect([readdirSync(folder), statSync(join(folder, RESERVE)).size]).toEqual([[RESERVE, RESERVE_FILE], 3 * MB]);
});

test("one that is stopped on its way leaves nothing", async () => {
  const folder = testFolder();
  const stop = new AbortController();
  const making = makeReserve(folder, stop.signal, 30 * MB);
  await expect.poll(() => existsSync(join(folder, RESERVE)), { interval: 1 }).toBe(true);
  stop.abort();
  await expect(making).rejects.toThrow();
  expect(readdirSync(folder)).toEqual([]);
});

test("a folder or a link in its place is neither followed nor deleted", async () => {
  for (const kind of ["folder", "link"]) {
    const { disk, state, folder, reserve, looked } = small(3 * GB);
    const real = join(folder, "real");
    mkdirSync(real);
    writeFileSync(join(real, "world"), "mine");
    if (kind === "folder") mkdirSync(reserve);
    else symlinkSync(real, reserve, "junction");
    said = [];
    disk.begin();
    await looked();
    state.free = MB;
    await looked();
    expect(dropReserve(folder)).toBe(false);
    expect([existsSync(reserve), readFileSync(join(real, "world"), "utf8")]).toEqual([true, "mine"]);
    expect(said.map(([line]) => line)).toEqual(["The reserve for a full disk cannot be made:", expect.stringContaining("is full")]);
  }
});

test("a write without room counts as full at once, other errors do not, and no reserve comes for a while", async () => {
  let now = 0;
  const { disk, state, heard, size, looked } = small(3 * GB, { steady: () => now });
  disk.begin();
  await expect.poll(size).toBe(3 * MB);
  for (const error of [full("SQLITE_BUSY"), full("EACCES"), new Error("ENOSPC"), null, undefined]) disk.failed(error);
  expect([disk.level(), size()]).toEqual(["low", 3 * MB]);
  for (const code of ["ENOSPC", "SQLITE_FULL"]) {
    state.free = 2 * GB - 4096;
    disk.failed(full(code));
    // In the same step: the next call can already need it.
    expect([disk.level(), disk.fits(0), size()]).toEqual(["full", { fits: false, missing: 0 }, undefined]);
    state.free = 3 * GB;
    await expect.poll(disk.level).toBe("low");
    await looked();
    expect(size()).toBeUndefined();
    now += 600_001;
    await expect.poll(size).toBe(3 * MB);
  }
  expect(heard).toEqual(["null low", "low full", "full low", "low full", "full low"]);
});

test("a write without room while 2 GB and enough files are free stops nothing, else it does, also when nobody can tell", async () => {
  const lost = () => { throw full("EIO"); };
  for (const [now, level] of [[() => says(2 * GB), "low"], [() => says(2 * GB - 4096), "full"], [() => says(9 * GB, 5e6, 200_000), "low"], [() => says(9 * GB, 5e6, 199_999), "full"], [() => ({ ...says(9 * GB), blocks: 0 }), "full"], [lost, "full"]] as const) {
    const { disk, size, looked } = small(3 * GB, { lookNow: now });
    const stopAll = vi.fn(() => null);
    disk.beforeFull(stopAll);
    disk.begin();
    await expect.poll(size).toBe(3 * MB);
    said = [];
    for (let i = 0; i < 2; i++) disk.failed(full());
    expect([disk.level(), stopAll.mock.calls.length, size(), said.length]).toEqual(level === "full" ? ["full", 1, undefined, 1] : ["low", 0, 3 * MB, 1]);
    await looked();
    expect(disk.level()).toBe("low");
  }
});

test("the reserve waits until the servers stand still, but not for ever, and not when there is room again", async () => {
  const { disk, state, size, looked, made } = small(3 * GB, { longest: 300 });
  let calls = 0;
  let stand = () => {};
  disk.beforeFull(() => (calls++, new Promise<void>((resolve) => (stand = resolve))));
  disk.begin();
  const fillUp = async () => {
    state.free = MB;
    await expect.poll(disk.level).toBe("full");
    await looked();
    // Asked once, not with every look, and not again by a write that fails meanwhile.
    disk.failed(full("EACCES"));
    expect(size()).toBe(3 * MB);
  };
  const room = async () => {
    state.free = 3 * GB;
    await made();
    await looked();
  };
  await room();
  await fillUp();
  stand();
  await expect.poll(size).toBeUndefined();
  await room();
  await fillUp();
  // The limit.
  await expect.poll(size).toBeUndefined();
  await room();
  await fillUp();
  await room();
  stand();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect([calls, size()]).toEqual([3, 3 * MB]);
  // Closed in the middle: the next start gives it back.
  await fillUp();
  disk.close();
  stand();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(size()).toBe(3 * MB);
});

test("full again while the servers of before still stop: it waits for the new ones", async () => {
  const { disk, state, size, looked, made } = small(3 * GB);
  const stands: (() => void)[] = [];
  disk.beforeFull(() => new Promise<void>((resolve) => stands.push(resolve)));
  disk.begin();
  await made();
  for (const free of [MB, 3 * GB, MB]) {
    state.free = free;
    await looked();
  }
  stands[0]();
  await looked();
  expect([stands.length, size()]).toEqual([2, 3 * MB]);
  stands[1]();
  await expect.poll(size).toBeUndefined();
});

test("servers that cannot be stopped do not keep the reserve", async () => {
  for (const wrong of [() => { throw new Error("no"); }, () => Promise.reject(new Error("no")), () => null]) {
    const { disk, state, size } = small(3 * GB);
    disk.beforeFull(wrong);
    disk.begin();
    await expect.poll(size).toBe(3 * MB);
    state.free = MB;
    await expect.poll(size).toBeUndefined();
  }
});

test("a look from before the failed write does not end it", async () => {
  const answers: ((stats: ReturnType<typeof says>) => void)[] = [];
  const { disk } = small(0, { look: () => new Promise((resolve) => answers.push(resolve)) });
  disk.begin();
  disk.failed(full());
  answers[0](says(50 * GB));
  await expect.poll(() => answers.length).toBe(2);
  expect(disk.level()).toBe("full");
  answers[1](says(50 * GB));
  await expect.poll(disk.level).toBe("fine");
});

test("full after a failed write ends by itself when no look works any more", async () => {
  // Never one that worked, one that did before, and one that never answers.
  for (const [works, lost, level] of [[0, () => Promise.reject(new Error("no")), "fine"], [1, () => Promise.reject(new Error("no")), "low"], [0, () => new Promise<never>(() => {}), "fine"]] as const) {
    let now = 0;
    const { disk, state, heard } = small(4 * GB, { quiet: 1000, steady: () => now, lookNow: () => { throw new Error("no"); }, look: () => (state.looks++ < works ? Promise.resolve(says(4 * GB)) : lost()) });
    const beat = () => new Promise((resolve) => setTimeout(resolve, 30));
    disk.begin();
    await beat();
    disk.failed(full());
    now = 999;
    await beat();
    expect([disk.level(), disk.isShort()]).toEqual(["full", true]);
    now = 1000;
    await expect.poll(disk.level).toBe(level);
    expect(disk.fits(0)).toEqual({ fits: true });
    await beat();
    expect(heard.at(-1)).toBe(`full ${level}`);
    // It counts again, as the first time.
    disk.failed(full());
    await beat();
    expect(disk.level()).toBe("full");
  }
});

test("closed, it looks no more", async () => {
  const { disk, state, looked } = small(3 * GB);
  disk.begin();
  await looked();
  disk.close();
  const { looks } = state;
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(state.looks).toBe(looks);
});

test("at a start the reserve goes only with less than 50 MB free", () => {
  const folder = testFolder();
  const there = (free: number) => {
    writeFileSync(join(folder, RESERVE), "x");
    makeRoom(folder, () => says(free));
    return existsSync(join(folder, RESERVE));
  };
  expect([there(LIMITS.full), there(LIMITS.full - 4096)]).toEqual([true, false]);
  expect(() => makeRoom(join(folder, "none"))).not.toThrow();
});

test("at a start with nearly no free file the reserve gives back the two it has", async () => {
  const folder = testFolder();
  const left = async (files: number, ffree: number) => {
    await makeReserve(folder, new AbortController().signal, MB);
    makeRoom(folder, () => says(50 * GB, files, ffree));
    return readdirSync(folder);
  };
  const both = [RESERVE, RESERVE_FILE];
  // A disk that says 0 for files has no such limit.
  expect([await left(5e6, 10), await left(0, 0), await left(5e6, 9), await left(5e6, 0)]).toEqual([both, both, [], []]);
});

test("what finds the disk full at a start is tried once more without the reserve", () => {
  const folder = testFolder();
  const tries = (error: Error) => {
    let count = 0;
    const work = () => {
      count++;
      if (existsSync(join(folder, RESERVE)) || error.message === "always") throw error;
      return "open";
    };
    try {
      return [withRoom(folder, work), count];
    } catch {
      return ["failed", count];
    }
  };
  const put = () => writeFileSync(join(folder, RESERVE), "x");
  put();
  expect(tries(full("SQLITE_FULL"))).toEqual(["open", 2]);
  put();
  expect(tries(full("SQLITE_CORRUPT"))).toEqual(["failed", 1]);
  expect(tries(Object.assign(new Error("always"), { code: "SQLITE_FULL" }))).toEqual(["failed", 2]);
  // Nothing to give any more.
  expect(tries(Object.assign(new Error("always"), { code: "SQLITE_FULL" }))).toEqual(["failed", 1]);
});

test("a change that finds the database full counts, and others hear it although it was undone", () => {
  const parts = testParts();
  const levels: string[] = [];
  parts.disk.onChange(({ level }) => parts.sessions.after(() => levels.push(level)));
  parts.db.exec("CREATE TABLE filler (x)");
  // Really full for SQLite: not one page more.
  parts.db.pragma(`max_page_count = ${parts.db.pragma("page_count", { simple: true })}`);
  expect(() => parts.sessions.change(() => parts.db.prepare("INSERT INTO filler VALUES (zeroblob(100000))").run())).toThrow(expect.objectContaining({ code: "SQLITE_FULL" }));
  expect([levels, parts.disk.level()]).toEqual([["full"], "full"]);
});

test("the last use of a session that finds no room counts too, and the session goes on", () => {
  const { db } = testParts();
  const touch = { run: () => { throw full("SQLITE_FULL"); } };
  const narrow = { prepare: (sql: string) => (sql.startsWith("UPDATE sessions SET usedAt") ? touch : db.prepare(sql)), transaction: db.transaction.bind(db), get inTransaction() { return db.inTransaction; } } as unknown as Db;
  let now = Date.now();
  const failed = vi.fn();
  const sessions = createSessions(narrow, () => now, failed);
  db.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'olivia', 'x', 1, 1, 0)");
  const { id } = sessions.change(({ open }) => open("a", { address: "127.0.0.1", userAgent: "" }));
  vi.spyOn(process, "emitWarning").mockImplementation(() => {});
  now += 61_000;
  sessions.use(id);
  expect(failed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "SQLITE_FULL" }));
  expect(sessions.byId(id)).not.toBeNull();
});

test("a file that finds no room in a call counts too, at the door of the bot as well", async () => {
  for (const build of [buildApp, buildDoor]) {
    const parts = testParts({ config: { botSecret: BOT_SECRET } });
    const app = build(parts)!;
    app.get("/api/file", { config: { access: "public" } }, () => Promise.reject(full()));
    expect((await app.inject({ url: "/api/file", headers: { host: "localhost:8080", authorization: `Bearer ${BOT_SECRET}` } })).statusCode).toBe(500);
    expect(parts.disk.level()).toBe("full");
  }
});

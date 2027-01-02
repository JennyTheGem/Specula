import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test, vi } from "vitest";
import { MINECRAFT } from "../../shared/minecraftVersions.ts";
import { createPlayerStats, readPlayerStats, STATS_LAST } from "./playerStats.ts";
import { MAX_ENTRIES, MAX_FILE, serverFiles } from "./serverFiles.ts";

const linux = process.platform === "linux";
const base = mkdtempSync(join(tmpdir(), "specula-stats-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

/** Windows needs a right for links to files. */
const canLink = (() => {
  try {
    symlinkSync(join(base, "nothing"), join(base, "link"));
    return true;
  } catch (error) {
    if (linux) throw error;
    return false;
  } finally {
    rmSync(join(base, "link"), { force: true });
  }
})();

const ID = "0f1e2d3c-4b5a-4968-8776-655443322110";
const OLD = ["world", "stats"];
const NEW = ["world", "players", "stats"];
const NONE = { playtime: 0, deaths: 0, mobs: 0, blocks: 0, distance: 0 };

let made = 0;
function fresh() {
  const data = join(base, String(++made));
  const top = join(data, "servers", "survival");
  mkdirSync(top, { recursive: true });
  const put = (content: unknown, folder = OLD, id = ID) => {
    mkdirSync(join(top, ...folder), { recursive: true });
    writeFileSync(join(top, ...folder, `${id}.json`), typeof content === "string" || Buffer.isBuffer(content) ? content : JSON.stringify(content));
  };
  const files = serverFiles(data, "survival");
  return { top, put, files, stats: (id = ID) => readPlayerStats(files, id) };
}
const custom = (values: object) => ({ stats: { "minecraft:custom": values }, DataVersion: 3465 });
/** What comes out of one file. */
async function of(content: unknown) {
  const { put, stats } = fresh();
  put(content);
  return stats();
}

/** As minecraft.wiki describes the file of each version. */
function fileOf(version: string): [content: object, folder: string[]] {
  const [major, minor] = version.split(".").map(Number);
  if (major === 1 && minor < 13)
    return [{ "stat.playOneMinute": 72_000, "stat.deaths": 3, "stat.mobKills": 41, "stat.mineBlock.minecraft.stone": 100, "stat.mineBlock.minecraft.dirt": 20, "stat.walkOneCm": 120_040, "stat.diveOneCm": 20, "stat.killEntity.Zombie": 41, "stat.craftItem.minecraft.stick": 9, "stat.damageDealt": 800 }, OLD];
  const time = major === 1 && minor < 17 ? "minecraft:play_one_minute" : "minecraft:play_time";
  const content = {
    stats: {
      "minecraft:custom": { [time]: 72_000, "minecraft:deaths": 3, "minecraft:mob_kills": 41, "minecraft:walk_one_cm": 120_040, "minecraft:walk_under_water_one_cm": 20, "minecraft:total_world_time": 90_000, "minecraft:player_kills": 5, "minecraft:jump": 7 },
      "minecraft:mined": { "minecraft:stone": 100, "minecraft:dirt": 20 },
      "minecraft:crafted": { "minecraft:stick": 9 },
      "minecraft:killed": { "minecraft:zombie": 41 },
    },
    DataVersion: 1,
  };
  return [content, major === 1 ? OLD : NEW];
}

test.each(Object.keys(MINECRAFT))("the numbers of %s", async (version) => {
  const { put, stats } = fresh();
  put(...fileOf(version));
  expect(await stats()).toEqual({ playtime: 3_600_000, deaths: 3, mobs: 41, blocks: 120, distance: 1201 });
});

test("what never happened is 0, and only the numbers in use have to be right", async () => {
  expect(await of({ stats: {}, DataVersion: 3465 })).toEqual(NONE);
  expect(await of({ "stat.leaveGame": 4 })).toEqual(NONE);
  const odd = { "minecraft:jump": -1, "minecraft:drop": null, "minecraft:bell_ring": "many", "minecraft:deaths": 2 };
  expect(await of({ stats: { "minecraft:custom": odd, "minecraft:used": [], "minecraft:broken": null }, DataVersion: null })).toEqual({ ...NONE, deaths: 2 });
  expect(await of({ "stat.jump": -1, "stat.drop": null, "stat.deaths": 2, other: [1] })).toEqual({ ...NONE, deaths: 2 });
});

test("both names for the time are never added up", async () => {
  expect(await of(custom({ "minecraft:play_one_minute": 100, "minecraft:play_time": 120 }))).toEqual({ ...NONE, playtime: 6000 });
});

test("the folder of the newest versions counts first, the old one only when nothing is there", async () => {
  const { put, stats } = fresh();
  put(custom({ "minecraft:deaths": 1 }));
  mkdirSync(join(base, String(made), "servers", "survival", ...NEW), { recursive: true });
  expect(await stats()).toEqual({ ...NONE, deaths: 1 });
  put(custom({ "minecraft:deaths": 2 }), NEW);
  expect(await stats()).toEqual({ ...NONE, deaths: 2 });
  // The old one would only be out of date.
  put("{", NEW);
  expect(await stats()).toBeNull();
});

const wrong: [string, string][] = ["-1", "1.5", "1e300", "1e999", "2147483648", "9007199254740991", '"7"', "null", "true", "[7]", "{}"].map((each) => [each, each]);
test.each(wrong)("%s is no number for any of the five", async (_, value) => {
  for (const key of ["play_time", "play_one_minute", "deaths", "mob_kills", "swim_one_cm"]) expect(await of(`{"stats":{"minecraft:custom":{"minecraft:${key}":${value}}}}`), key).toBeNull();
  expect(await of(`{"stats":{"minecraft:mined":{"minecraft:stone":${value}}}}`)).toBeNull();
  for (const key of ["playOneMinute", "deaths", "mobKills", "mineBlock.minecraft.stone", "swimOneCm"]) expect(await of(`{"stat.${key}":${value}}`), key).toBeNull();
});

test("the largest number of Minecraft still counts, and a sum can be larger", async () => {
  const max = 2_147_483_647;
  expect(await of(custom({ "minecraft:deaths": max, "minecraft:play_time": max, "minecraft:walk_one_cm": max, "minecraft:swim_one_cm": max }))).toEqual({ ...NONE, deaths: max, playtime: max * 50, distance: Math.round(max / 50) });
  expect(await of({ stats: { "minecraft:mined": { a: max, b: max } } })).toEqual({ ...NONE, blocks: 2 * max });
});

test("no usable file is null", async () => {
  expect(await fresh().stats()).toBeNull();
  const bad = ["", "{", "null", "7", '"stats"', "[]", "{}", '{"DataVersion":1}', '{"stats":null}', '{"stats":[]}', '{"stats":7}', '{"stats":{"minecraft:custom":[]}}', '{"stats":{"minecraft:mined":null}}', '{"stats":{},"stat.deaths":1}', "[".repeat(900_000), Buffer.from([0x7b, 0xff, 0x7d])];
  for (const each of bad) expect(await of(each), String(each).slice(0, 40)).toBeNull();
});

test("a file that is too large, or has too many entries, is null", async () => {
  const text = JSON.stringify(custom({ "minecraft:deaths": 1 }));
  expect(await of(text.padEnd(MAX_FILE))).toEqual({ ...NONE, deaths: 1 });
  expect(await of(text.padEnd(MAX_FILE + 1))).toBeNull();
  const mined = (count: number) => ({ stats: { "minecraft:mined": Object.fromEntries(Array.from({ length: count }, (_, i) => [`m:${i}`, 1])) } });
  expect(await of(mined(MAX_ENTRIES))).toEqual({ ...NONE, blocks: MAX_ENTRIES });
  expect(await of(mined(MAX_ENTRIES + 1))).toBeNull();
});

test("__proto__ is only a key", async () => {
  expect(await of('{"__proto__":{"stats":{}}}')).toBeNull();
  expect(await of('{"stats":{"__proto__":{"minecraft:deaths":9},"minecraft:custom":{"__proto__":{"minecraft:deaths":9},"constructor":1}}}')).toEqual(NONE);
  expect(await of('{"stats":{"minecraft:mined":{"__proto__":4}}}')).toEqual({ ...NONE, blocks: 4 });
  expect(({} as Record<string, unknown>)["minecraft:deaths"]).toBeUndefined();
});

test("an id that is none opens no file", async () => {
  const readMap = vi.fn();
  for (const id of ["", "nora", "../../other/a", `../stats/${ID}`, ID.toUpperCase(), ID.replaceAll("-", ""), `${ID}\n`, `${ID}/..`, `${ID}\0`]) expect(await readPlayerStats({ readMap }, id), id).toBeNull();
  expect(readMap).not.toHaveBeenCalled();
});

test("a player without a Minecraft account has an id of version 3", async () => {
  const { put, stats } = fresh();
  const offline = "0f1e2d3c-4b5a-3968-8776-655443322110";
  put(custom({ "minecraft:deaths": 1 }), OLD, offline);
  expect(await stats(offline)).toEqual({ ...NONE, deaths: 1 });
});

test("a folder in place of the file, and a link in place of its folder, are null", async () => {
  const one = fresh();
  mkdirSync(join(one.top, ...OLD, `${ID}.json`), { recursive: true });
  expect(await one.stats()).toBeNull();

  const two = fresh();
  two.put(custom({ "minecraft:deaths": 1 }), ["elsewhere"]);
  mkdirSync(join(two.top, "world"));
  symlinkSync(join(two.top, "elsewhere"), join(two.top, ...OLD), "junction");
  expect(await two.stats()).toBeNull();
});

test.skipIf(!canLink)("a link in place of the file is null", async () => {
  const { put, top, stats } = fresh();
  put(custom({ "minecraft:deaths": 1 }), ["elsewhere"]);
  mkdirSync(join(top, ...OLD), { recursive: true });
  symlinkSync(join(top, "elsewhere", `${ID}.json`), join(top, ...OLD, `${ID}.json`));
  expect(await stats()).toBeNull();
});

test.skipIf(!linux)("a pipe in place of the file is null, and nothing waits for it", async () => {
  const { top, stats } = fresh();
  mkdirSync(join(top, ...OLD), { recursive: true });
  execFileSync("mkfifo", [join(top, ...OLD, `${ID}.json`)]);
  expect(await stats()).toBeNull();
});

test("without the folder of the server it is null, trouble of the machine is thrown", async () => {
  const { top, stats } = fresh();
  rmSync(top, { recursive: true });
  expect(await stats()).toBeNull();
  await expect(readPlayerStats({ readMap: () => Promise.reject(new Error("EMFILE")) }, ID)).rejects.toThrow("EMFILE");
});

test("whoever asks at once or again within seconds shares one read, then it is read again", async () => {
  const { files, put } = fresh();
  const other = "1f1e2d3c-4b5a-4968-8776-655443322110";
  put(custom({ "minecraft:deaths": 1 }), NEW);
  put(custom({ "minecraft:deaths": 5 }), NEW, other);
  const readMap = vi.fn(files.readMap) as typeof files.readMap & ReturnType<typeof vi.fn>;
  // The same player on another server.
  const there = fresh();
  there.put(custom({ "minecraft:deaths": 8 }));
  let now = 0;
  const stats = createPlayerStats((server) => (server === "survival" ? { readMap } : there.files), () => now);
  const ask = async (...asked: [server: string, id: string][]) => (await Promise.all(asked.map((one) => stats(...one)))).map((each) => each?.deaths);
  expect(await ask(["survival", ID], ["survival", ID], ["survival", other], ["creative", ID])).toEqual([1, 1, 5, 8]);
  put(custom({ "minecraft:deaths": 2 }), NEW);
  now = STATS_LAST - 1;
  expect([await ask(["survival", ID]), readMap.mock.calls.length]).toEqual([[1], 2]);
  now = STATS_LAST;
  expect([await ask(["survival", ID]), readMap.mock.calls.length]).toEqual([[2], 3]);
});

test("one file is read at a time, and one that fails does not stop the next", async () => {
  const reads: { missing: () => void; fails: (error: Error) => void }[] = [];
  const readMap = () => new Promise<{ state: "missing" }>((resolve, fails) => void reads.push({ missing: () => resolve({ state: "missing" }), fails }));
  const stats = createPlayerStats(() => ({ readMap }), () => 0);
  const asked = [stats("survival", ID), stats("creative", ID)].map((one) => one.catch((error: Error) => error.message));
  await new Promise(setImmediate);
  expect(reads).toHaveLength(1);
  reads[0].fails(new Error("EMFILE"));
  expect(await asked[0]).toBe("EMFILE");
  await new Promise(setImmediate);
  expect(reads).toHaveLength(2);
  reads[1].missing();
  await new Promise(setImmediate);
  reads[2].missing();
  expect(await asked[1]).toBeNull();
});

test("trouble of the machine is not kept", async () => {
  const readMap = vi.fn().mockRejectedValueOnce(new Error("EMFILE")).mockResolvedValue({ state: "missing" });
  const stats = createPlayerStats(() => ({ readMap }), () => 0);
  await expect(stats("survival", ID)).rejects.toThrow("EMFILE");
  expect(await stats("survival", ID)).toBeNull();
});

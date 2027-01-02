import { closeSync, constants, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, expect, onTestFinished, test } from "vitest";
import type { Pause } from "./openSafely.ts";
import { bansMark, readBans, readWhitelist, whitelistMark, writeBans, writeWhitelist, type Banned } from "./playerLists.ts";
import { MAX_ENTRIES, serverFiles, ServerFolderError } from "./serverFiles.ts";

const linux = process.platform === "linux";
const base = mkdtempSync(join(tmpdir(), "specula-lists-"));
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

const MIRA = "11111111-aaaa-4bbb-8ccc-0123456789ab";
const JONAS = "22222222-aaaa-4bbb-8ccc-0123456789ab";
const STEVE = "00000000-0000-0000-0009-01f2a3b4c5d6";
const MAX_LIST = 5_000_000;
const plainId = (uuid: string) => uuid.replaceAll("-", "");

let made = 0;
function fresh(pause?: Pause) {
  const data = join(base, String(++made));
  const top = join(data, "servers", "survival");
  mkdirSync(top, { recursive: true });
  const put = (name: string, content: unknown) => writeFileSync(join(top, name), typeof content === "string" || Buffer.isBuffer(content) ? content : JSON.stringify(content));
  return { top, files: serverFiles(data, "survival", pause), whitelist: (content: unknown) => put("whitelist.json", content), bans: (content: unknown) => put("banned-players.json", content) };
}
const read = (entries: unknown[], leftOut = 0) => ({ state: "read", entries, leftOut, mark: expect.any(String) });
const broken = { state: "broken", mark: expect.any(String) };
const ban = (more: Partial<Banned> = {}): Banned => ({ uuid: MIRA, name: "mira_01", created: Date.UTC(2027, 0, 1, 20, 30), source: "Server", expires: null, reason: "Griefing", ...more });

test("ids come out in one shape, the last entry of an id counts, also with a BOM and CRLF", async () => {
  const { files, whitelist, bans } = fresh();
  const list = [{ uuid: plainId(MIRA).toUpperCase(), name: "old" }, { uuid: JONAS.toUpperCase(), name: "jonas", level: { a: [1] } }, { uuid: MIRA, name: "mira_01" }, { uuid: STEVE, name: ".Steve" }];
  whitelist(`\ufeff${JSON.stringify(list, null, 2).replaceAll("\n", "\r\n")}\r\n`);
  const players = [{ uuid: MIRA, name: "mira_01" }, { uuid: JONAS, name: "jonas" }, { uuid: STEVE, name: ".Steve" }];
  expect(await readWhitelist(files)).toEqual(read(players));
  bans([{ uuid: MIRA, name: "a", expires: "2027-01-01 21:30:00 +0100" }, { uuid: MIRA, name: "b", expires: "forever", by: 1 }]);
  expect(await readBans(files)).toEqual(read([{ uuid: MIRA, name: "b", created: null, source: "(Unknown)", expires: null, reason: null }]));
});

test("an id with dashes counts before the same one without, which the game ignores", async () => {
  const { files, bans, whitelist } = fresh();
  const real = { uuid: MIRA, name: "real", expires: "forever" };
  const ignored = { uuid: plainId(MIRA), name: "ignored", expires: "2020-01-01 00:00:00 +0000" };
  for (const list of [[real, ignored], [ignored, real]]) {
    bans(list);
    whitelist(list);
    expect(await readBans(files)).toEqual(read([expect.objectContaining({ name: "real", expires: null })]));
    expect(await readWhitelist(files)).toEqual(read([{ uuid: MIRA, name: "real" }]));
  }
  bans([{ ...ignored, name: "old" }, ignored]);
  expect(await readBans(files)).toEqual(read([expect.objectContaining({ uuid: MIRA, name: "ignored" })]));
});

test("both lists are the same after writing, in the form the game writes", async () => {
  const { files, top } = fresh();
  const players = [{ uuid: MIRA, name: "mira_01" }, { uuid: STEVE, name: ".Steve" }, { uuid: JONAS, name: '@a "x" \ud83d\ude80\n' }];
  await writeWhitelist(files, players);
  expect(await readWhitelist(files)).toEqual(read(players));
  const bans = [
    ban({ reason: 'He said "no" \\ \ud83d\ude80 \u2028 \ud800\n@a', expires: Date.UTC(2027, 5, 1) }),
    ban({ uuid: JONAS, reason: null, created: null }),
    ban({ uuid: STEVE, name: "", reason: "", source: "" }),
  ];
  await writeBans(files, bans);
  expect(await readBans(files)).toEqual(read([{ ...bans[0]!, reason: bans[0]!.reason!.replace("\ud800", "\ufffd") }, ...bans.slice(1)]));
  const [first, second] = JSON.parse(readFileSync(join(top, "banned-players.json"), "utf8"));
  expect(first).toEqual({ uuid: MIRA, name: "mira_01", created: "2027-01-01 20:30:00 +0000", source: "Server", expires: "2027-06-01 00:00:00 +0000", reason: bans[0]!.reason });
  // The game stops at a null, so what is not there has no line.
  expect(second).toEqual({ uuid: JONAS, name: "mira_01", source: "Server", expires: "forever" });
  await writeWhitelist(files, [{ uuid: plainId(MIRA).toUpperCase(), name: "old" }, { uuid: MIRA, name: "new" }]);
  expect(JSON.parse(readFileSync(join(top, "whitelist.json"), "utf8"))).toEqual([{ uuid: MIRA, name: "new" }]);
  for (const write of [writeWhitelist, writeBans]) await write(files, []);
  for (const each of [readWhitelist, readBans]) expect(await each(files)).toEqual(read([]));
});

test("a file that is not usable is never an empty list", async () => {
  const { files, whitelist, bans, top } = fresh();
  for (const each of [readWhitelist, readBans]) expect(await each(files)).toEqual({ state: "missing", mark: "missing" });
  // @ts-expect-error nobody gets to the entries without a look at the state
  expect((await readBans(files)).entries).toBe(undefined);
  const good = JSON.stringify([ban()]);
  const cases = ["", " ", "{}", "null", good.slice(0, -1), `[${good.slice(1, -1)},]`, `${good}]`, Buffer.from('[{"uuid":"\xff"}]', "latin1"), " ".repeat(MAX_LIST) + good, JSON.stringify(Array(MAX_ENTRIES + 1).fill({}))];
  for (const [i, content] of cases.entries()) {
    whitelist(content);
    bans(content);
    expect([i, await readWhitelist(files), await readBans(files)]).toEqual([i, broken, broken]);
  }
  for (const [name, each] of [["whitelist.json", readWhitelist], ["banned-players.json", readBans]] as const) {
    rmSync(join(top, name));
    mkdirSync(join(top, name));
    expect(await each(files)).toEqual(broken);
  }
  await expect(writeBans(files, [])).rejects.toEqual(expect.objectContaining({ constructor: ServerFolderError, problem: "blocked" }));
});

(canLink ? test : test.skip)(`a link gives nothing of what is behind it, and a write leaves that alone${canLink ? "" : " (skipped: this Windows allows no links to files)"}`, async () => {
  const { files, top } = fresh();
  const outside = join(top, "..", "outside.json");
  const secret = JSON.stringify([ban()]);
  writeFileSync(outside, secret);
  for (const [name, each, mark, write] of [["whitelist.json", readWhitelist, whitelistMark, writeWhitelist], ["banned-players.json", readBans, bansMark, writeBans]] as const) {
    symlinkSync(outside, join(top, name));
    expect(await each(files)).toEqual({ state: "broken", mark: "link" });
    expect(await mark(files)).toBe("link");
    await write(files, []);
    expect(await each(files)).toEqual(read([]));
  }
  expect(readFileSync(outside, "utf8")).toBe(secret);
});

test("a link to a folder in place of a list is not followed", async () => {
  const { files, top } = fresh();
  const outside = join(top, "..", "outside");
  mkdirSync(outside);
  for (const name of ["whitelist.json", "banned-players.json"]) symlinkSync(outside, join(top, name), "junction");
  for (const each of [readWhitelist, readBans]) expect(await each(files)).toEqual({ state: "broken", mark: "link" });
  for (const mark of [whitelistMark, bansMark]) expect(await mark(files)).toBe("link");
});

test("only what the game ignores too is left out, and it is counted", async () => {
  const { files, whitelist, bans } = fresh();
  const good = { uuid: JONAS, name: "jonas" };
  const ignored = [{}, { uuid: MIRA }, { name: "mira_01" }, { uuid: "", name: "a" }, { uuid: "mira", name: "a" }, { uuid: `${plainId(MIRA)}0`, name: "a" }];
  whitelist([...ignored, good]);
  bans([...ignored, good]);
  expect(await readWhitelist(files)).toEqual(read([good], ignored.length));
  expect(await readBans(files)).toMatchObject({ state: "read", entries: [good], leftOut: ignored.length });
  // The game stops at these, or takes them for another id.
  const unclear = [null, 1, "a", [], [good], { uuid: null, name: "a" }, { uuid: [MIRA], name: "a" }, { uuid: MIRA, name: null }, { uuid: MIRA, name: 5 }, { uuid: "1-1-1-1-1", name: "a" }, { uuid: MIRA.slice(0, -1), name: "a" }];
  for (const [i, entry] of unclear.entries()) {
    whitelist([good, entry]);
    bans([good, entry]);
    expect([i, await readWhitelist(files), await readBans(files)]).toEqual([i, broken, broken]);
  }
  for (const field of ["created", "source", "expires", "reason"])
    for (const value of [null, 5, {}, ["a"]]) {
      bans([{ ...good, [field]: value }]);
      expect([field, value, await readBans(files)]).toEqual([field, value, broken]);
    }
});

test("__proto__ and constructor are only fields", async () => {
  const { files, whitelist, bans } = fresh();
  const inner = JSON.stringify({ uuid: MIRA, name: "mira_01", reason: "x", expires: 5 });
  const text = `[{"__proto__":${inner},"constructor":${inner}},{"uuid":"${JONAS}","name":"jonas","__proto__":${inner},"constructor":null}]`;
  whitelist(text);
  bans(text);
  expect(await readWhitelist(files)).toEqual(read([{ uuid: JONAS, name: "jonas" }], 1));
  expect(await readBans(files)).toEqual(read([{ uuid: JONAS, name: "jonas", created: null, source: "(Unknown)", expires: null, reason: null }], 1));
});

test("a ban with an end keeps its times, whatever the time zone", async () => {
  const before = process.env.TZ;
  onTestFinished(() => void (before === undefined ? delete process.env.TZ : (process.env.TZ = before)));
  const offsets = new Set<number>();
  const seen: unknown[] = [];
  for (const zone of ["America/New_York", "Asia/Tokyo"]) {
    process.env.TZ = zone;
    offsets.add(new Date(0).getTimezoneOffset());
    for (const [created, expires] of [["2027-01-01 21:30:05 +0100", "2027-03-28 02:30:00 +0100"], ["2027-01-01 15:30:05 -0500", "2027-03-28 07:00:00 +0530"]]) {
      const { files, bans } = fresh();
      bans([{ uuid: MIRA, name: "mira_01", created, source: "Server", expires, reason: "x" }]);
      const first = await readBans(files);
      if (first.state !== "read") throw new Error(first.state);
      await writeBans(files, first.entries);
      expect(await readBans(files)).toEqual(read(first.entries));
      seen.push([first.entries[0]!.created, first.entries[0]!.expires]);
    }
  }
  expect(offsets.size).toBe(2);
  expect(seen).toEqual(Array(4).fill([Date.UTC(2027, 0, 1, 20, 30, 5), Date.UTC(2027, 2, 28, 1, 30)]));
});

test("a date is read as Java reads it, or the file is broken", async () => {
  const { files, bans } = fresh();
  // What SimpleDateFormat of Java 17 gave for each.
  const java: [string, number | null, "broken"?][] = [
    ["2027-01-01 21:30:00 +0100", 1798835400000],
    ["2027-02-30 00:00:00 +0000", 1803945600000],
    ["2027-01-01 24:00:00 +0000", 1798848000000],
    ["9999-12-31 23:59:59 +0000", 253402300799000],
    // Nobody could write these again.
    ["9999-12-31 23:59:59 -2359", null],
    ["1900-01-01 00:00:00 +0100", null],
    ["forever", null],
    ["", null],
    ["2027-01-01", null],
    ["2027-01-01T21:30:00Z", null],
    ["1798835400000", null],
    ["2027-01-01 21:30:00", null],
    ["2027-13-01 00:00:00 +0000", 1830297600000, "broken"],
    ["2027-01-01 21:30:60 +0000", 1798839060000, "broken"],
    ["2027-1-1 1:2:3 +0100", 1798761723000, "broken"],
    ["2027-01-01 21:30:00 CET", 1798835400000, "broken"],
    [" 2027-01-01 21:30:00 +0100", 1798835400000, "broken"],
    ["2027- 01-01  21:30:00  +0100", 1798835400000, "broken"],
    ["2027-01-01 21:30:00 +0100 x", 1798835400000, "broken"],
    ["\uff12027-01-01 21:30:00 +0100", 1798835400000, "broken"],
    ["0050-01-01 00:00:00 +0000", -60589468800000, "broken"],
    ["1500-01-01 00:00:00 +0000", -14830992000000, "broken"],
    // These with Java 26, all but the last with 25 too.
    ["2E3-01-01 1:1:1 +0000", 946688461000, "broken"],
    ["2027-01-01 21E0:30:00 +0100", 1798835400000, "broken"],
    ["2027-01-01 21:30:\u221e +0100", 3946319047000, "broken"],
    ["2027-01-01 21:30:00\u00a0+0100", 1798835400000, "broken"],
    ["\u22122027-02-01 21:30:00 +0100", -126131830200000, "broken"],
  ];
  for (const [text, time, other] of java)
    for (const field of ["created", "expires"]) {
      bans([{ uuid: MIRA, name: "mira_01", [field]: text }]);
      const list = await readBans(files);
      expect([text, list]).toEqual([text, other ? broken : read([expect.objectContaining({ [field]: time })])]);
    }
  // A mod can write any text, and a slow pattern would stop all of Specula.
  const start = performance.now();
  for (const long of ["1:1:1".padEnd(900_000), "1:1:1".padEnd(900_000, "1"), "1".repeat(900_000), "1:1:".padEnd(900_000, "1 ") + "x", ":".repeat(900_000), "1:1:".padEnd(4_900_000)]) {
    bans([{ uuid: MIRA, name: "mira_01", expires: long }]);
    await readBans(files);
  }
  expect(performance.now() - start).toBeLessThan(2000);
});

test("refuses what could not be read again, and the old file stays", async () => {
  const { files } = fresh();
  await writeWhitelist(files, [{ uuid: MIRA, name: "mira_01" }]);
  await writeBans(files, [ban()]);
  for (const uuid of ["", "mira_01", "1-1-1-1-1", `${MIRA}0`, `${MIRA}\n`]) {
    await expect(writeWhitelist(files, [{ uuid, name: "a" }])).rejects.toThrow(TypeError);
    await expect(writeBans(files, [ban({ uuid })])).rejects.toThrow(TypeError);
  }
  for (const time of [1, 1798835400500, NaN, Infinity, Date.UTC(1500, 0), Date.UTC(10000, 0)])
    for (const field of ["created", "expires"]) await expect(writeBans(files, [ban({ [field]: time })])).rejects.toThrow(RangeError);
  const many = (length: number) => Array.from({ length }, (_, i) => ({ uuid: `${String(i).padStart(8, "0")}${MIRA.slice(8)}`, name: "x" }));
  await expect(writeWhitelist(files, many(MAX_ENTRIES + 1))).rejects.toThrow(RangeError);
  await expect(writeBans(files, [ban({ reason: "x".repeat(MAX_LIST) })])).rejects.toThrow(RangeError);
  expect(await readWhitelist(files)).toEqual(read([{ uuid: MIRA, name: "mira_01" }]));
  expect(await readBans(files)).toEqual(read([ban()]));
  await writeWhitelist(files, many(MAX_ENTRIES));
  expect(await readWhitelist(files)).toEqual(read(many(MAX_ENTRIES)));
  // More than MAX_FILE.
  const full = many(MAX_ENTRIES).map((each) => ban({ ...each, reason: "y".repeat(200) }));
  await writeBans(files, full);
  expect(await readBans(files)).toEqual(read(full));
});

test("the mark is another one after every change, and only then", async () => {
  const { files, top, whitelist } = fresh();
  const path = join(top, "whitelist.json");
  const first = await writeWhitelist(files, [{ uuid: MIRA, name: "mira_01" }]);
  const marks = [first];
  expect(await whitelistMark(files)).toBe(first);
  expect((await readWhitelist(files)).mark).toBe(first);
  expect(await bansMark(files)).toBe("missing");

  // The same size and file, as when the game puts another player in.
  const { size } = statSync(path);
  await sleep(20);
  writeFileSync(path, readFileSync(path, "utf8").replace("mira_01", "mira_02"));
  expect(statSync(path).size).toBe(size);
  marks.push(await whitelistMark(files));
  expect((await readWhitelist(files)).mark).toBe(marks[1]);

  // The same size and time, but another file.
  const time = new Date(1_700_000_000_000);
  utimesSync(path, time, time);
  marks.push(await whitelistMark(files));
  const again = await writeWhitelist(files, [{ uuid: MIRA, name: "mira_03" }]);
  marks.push(again);
  utimesSync(path, time, time);
  marks.push(await whitelistMark(files));

  // The same time and file, but longer.
  writeFileSync(path, `${readFileSync(path, "utf8")}\n`);
  utimesSync(path, time, time);
  marks.push(await whitelistMark(files));

  // A broken one has a mark too, so nobody reads it again and again.
  whitelist("");
  marks.push((await readWhitelist(files)).mark);
  expect(await whitelistMark(files)).toBe(marks.at(-1));
  rmSync(path);
  marks.push(await whitelistMark(files));
  expect(new Set(marks).size).toBe(marks.length);
});

test("a change while the file is read gives another mark than the read", async () => {
  let change = true;
  const { files, top, whitelist } = fresh(async (moment) => {
    if (moment !== "read" || !change) return;
    change = false;
    await sleep(20);
    writeFileSync(join(top, "whitelist.json"), JSON.stringify([{ uuid: JONAS, name: "jonas" }]));
  });
  whitelist([{ uuid: MIRA, name: "mira_" }]);
  const list = await readWhitelist(files);
  expect(await whitelistMark(files)).not.toBe(list.mark);
});

test("a write while another one runs leaves both files whole, and each has its own mark", async () => {
  let wait = 200;
  const { files, top } = fresh(async (moment) => {
    if (moment !== "rename") return;
    const mine = wait;
    wait = 0;
    await sleep(mine);
  });
  const marks = await Promise.all([writeWhitelist(files, [{ uuid: MIRA, name: "a" }]), writeBans(files, [ban()]), writeWhitelist(files, [{ uuid: JONAS, name: "b" }])]);
  expect(await readWhitelist(files)).toEqual({ ...read([{ uuid: JONAS, name: "b" }]), mark: marks[2] });
  expect(await readBans(files)).toEqual({ ...read([ban()]), mark: marks[1] });
  expect(readdirSync(top).sort()).toEqual(["banned-players.json", "whitelist.json"]);
});

test("two changes at once: the second one is refused instead of losing the first", async () => {
  let between = () => {};
  const { files, bans } = fresh((moment) => moment === "rename" && between());
  const add = async (uuid: string) => {
    const list = await readBans(files);
    return writeBans(files, [...(list.state === "read" ? list.entries : []), ban({ uuid })], list.mark);
  };
  const ids = async () => {
    const list = await readBans(files);
    return list.state === "read" && list.entries.map((each) => each.uuid).sort();
  };
  const changed = expect.objectContaining({ constructor: ServerFolderError, problem: "changed" });
  // The first time there is no file yet.
  const both = await Promise.allSettled([add(MIRA), add(JONAS)]);
  expect(both.map((each) => each.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(both.find((each) => each.status === "rejected")).toMatchObject({ reason: changed });
  expect(await ids()).toHaveLength(1);
  for (const uuid of [MIRA, JONAS]) await add(uuid);
  expect(await ids()).toEqual([MIRA, JONAS]);
  // The game writes at the last moment.
  between = () => bans([ban({ uuid: STEVE })].map(({ uuid, name }) => ({ uuid, name })));
  await expect(add(MIRA)).rejects.toEqual(changed);
  expect(await ids()).toEqual([STEVE]);
});

const windows = process.platform === "win32";
(windows ? test : test.skip)(`a list that another program has for itself is broken, and fine afterwards${windows ? "" : " (skipped: only on Windows)"}`, async () => {
  const { files, top } = fresh();
  await writeBans(files, [ban()]);
  // UV_FS_O_EXLOCK: nobody else may open it.
  const lock = openSync(join(top, "banned-players.json"), constants.O_RDWR | 0x10000000);
  try {
    expect(await readBans(files)).toEqual({ state: "broken", mark: "unreadable" });
    expect(await bansMark(files)).toBe("unreadable");
  } finally {
    closeSync(lock);
  }
  expect(await readBans(files)).toEqual(read([ban()]));
});

(windows ? test : test.skip)(`a change while a write waits for the old file is not lost${windows ? "" : " (skipped: only on Windows)"}`, async () => {
  let held = -1;
  const { files, top, bans } = fresh((moment) => {
    if (moment !== "rename" || held < 0) return;
    const handle = held;
    setTimeout(() => {
      bans([{ uuid: STEVE, name: "a" }]);
      closeSync(handle);
    }, 50);
  });
  const mark = await writeBans(files, [ban()]);
  // As the game while it writes: the file can be read, but not replaced.
  held = openSync(join(top, "banned-players.json"), "r+");
  await expect(writeBans(files, [ban({ uuid: JONAS })], mark)).rejects.toMatchObject({ constructor: ServerFolderError, problem: "changed" });
  expect(await readBans(files)).toEqual(read([expect.objectContaining({ uuid: STEVE })]));
});

test("without the folder of the server everything throws", async () => {
  const { files, top } = fresh();
  rmSync(top, { recursive: true });
  for (const each of [() => readWhitelist(files), () => readBans(files), () => whitelistMark(files), () => bansMark(files), () => writeWhitelist(files, []), () => writeBans(files, [])])
    await expect(each()).rejects.toEqual(expect.objectContaining({ constructor: ServerFolderError, problem: "missing" }));
});

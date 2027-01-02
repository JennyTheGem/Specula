import { execFileSync } from "node:child_process";
import { scrypt } from "node:crypto";
import { appendFileSync, chmodSync, closeSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { text } from "node:stream/consumers";
import { afterAll, expect, onTestFinished, test } from "vitest";
import { isServerId, newServerId } from "../../shared/newServer.ts";
import type { Pause } from "./openSafely.ts";
import { folderSize, hasServerFolder, isFileName, mapOf, MAX_ENTRIES, MAX_FILE, serverFiles, ServerFolderError, textOf } from "./serverFiles.ts";

const linux = process.platform === "linux";
const base = mkdtempSync(join(tmpdir(), "specula-files-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

/** Windows needs a right for links to files, those to folders are always possible as a junction. */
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
const withLinks = canLink ? test : test.skip;
const LINKS = canLink ? "" : " (skipped: this Windows allows no links to files)";
const onLinux = linux ? test : test.skip;
const LINUX = linux ? "" : " (skipped: only on Linux)";

let made = 0;
/** A data folder with the server "survival", and a neighbour with a real file. */
function fresh(pause?: Pause) {
  const data = join(base, String(++made));
  const top = join(data, "servers", "survival");
  const outside = join(data, "servers", "other");
  for (const folder of [top, outside]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(outside, "a.json"), '["secret"]');
  const put = (names: string[], content: string | Buffer) => {
    mkdirSync(join(top, ...names.slice(0, -1)), { recursive: true });
    writeFileSync(join(top, ...names), content);
  };
  return { data, top, outside, put, files: serverFiles(data, "survival", pause) };
}

test("the size of a folder is what all below it takes, and a link leads nowhere", async () => {
  const { top, outside, put } = fresh();
  const size = (folder = top) => folderSize(folder, new AbortController().signal);
  const empty = await size();
  const block = Buffer.alloc(300_000, "x");
  put(["a.bin"], block);
  put(["world", "region", "b.bin"], block);
  const both = (await size()) - empty;
  expect(both).toBeGreaterThanOrEqual(600_000);
  expect(both).toBeLessThan(700_000);
  writeFileSync(join(outside, "big.bin"), Buffer.alloc(2_000_000, "x"));
  linkFolder(outside, join(top, "world", "link"));
  expect((await size()) - empty).toBeLessThan(700_000);
  // Neither one in its own place.
  linkFolder(outside, join(top, "..", "swapped"));
  expect([await size(join(top, "..", "swapped")), await size(join(top, "none")), await size(join(top, "a.bin"))]).toEqual([0, 0, 0]);
});

test("counting a folder ends when it is told to", async () => {
  const { top, put } = fresh();
  for (let i = 0; i < 300; i++) put([`${i}.txt`], "x");
  let asked = 0;
  const signal = { throwIfAborted() { if (++asked > 10) throw new Error("the end"); } } as AbortSignal;
  await expect(folderSize(top, signal)).rejects.toThrow("the end");
  // Not one file more.
  expect(asked).toBeLessThan(15);
});

withLinks(`a link to a file counts itself only${LINKS}`, async () => {
  const { top, outside } = fresh();
  writeFileSync(join(outside, "big.bin"), Buffer.alloc(2_000_000, "x"));
  symlinkSync(join(outside, "big.bin"), join(top, "link"));
  expect(await folderSize(top, new AbortController().signal)).toBeLessThan(100_000);
});

onLinux(`a folder that is swapped for a link while it is counted leads nowhere else${LINUX}`, async () => {
  const { top, outside, put } = fresh();
  writeFileSync(join(outside, "big.bin"), Buffer.alloc(2_000_000, "x"));
  put(["world", "region"], Buffer.alloc(300_000, "x"));
  let looks = 0;
  const size = await folderSize(top, new AbortController().signal, (moment) => {
    if (moment !== "read" || ++looks !== 2) return;
    renameSync(join(top, "world"), join(top, "real"));
    symlinkSync(outside, join(top, "world"));
  });
  expect(looks).toBe(2);
  // The folder that was opened, and only that.
  expect(size).toBeGreaterThanOrEqual(300_000);
  expect(size).toBeLessThan(700_000);
});

const linkFolder = (to: string, at: string) => symlinkSync(to, at, "junction");
const no = (why: string) => ({ state: "unusable", why });
const problem = (problem: string) => expect.objectContaining({ constructor: ServerFolderError, problem });
const any = (value: unknown) => value;

test("reads a file as bytes, and says when there is none", async () => {
  const { files, put } = fresh();
  put(["world", "stats", "a.bin"], Buffer.from([0, 255, 10]));
  put(["empty"], "");
  expect(await files.read(["world", "stats", "a.bin"])).toEqual({ state: "read", value: Buffer.from([0, 255, 10]) });
  expect(await files.read(["empty"])).toEqual({ state: "read", value: Buffer.alloc(0) });
  expect(await files.read(["gone"])).toEqual({ state: "missing" });
  expect(await files.read(["gone", "a"])).toEqual({ state: "missing" });
  expect(await files.read(["world"])).toEqual(no("kind"));
});

withLinks(`a link in place of the file is not followed${LINKS}`, async () => {
  const { files, top, outside } = fresh();
  symlinkSync(join(outside, "a.json"), join(top, "ops.json"));
  symlinkSync(join(outside, "none"), join(top, "dangling"));
  expect(await files.read(["ops.json"])).toEqual(no("link"));
  expect(await files.read(["dangling"])).toEqual(no("link"));
});

test("a link in place of a folder on the way is not followed, wherever it leads", async () => {
  const { files, top, outside, put } = fresh();
  put(["real", "a.json"], "[]");
  mkdirSync(join(top, "world"));
  linkFolder(outside, join(top, "world", "stats"));
  linkFolder(join(top, "real"), join(top, "inside"));
  expect(await files.read(["world", "stats", "a.json"])).toEqual(no(linux ? "outside" : "link"));
  expect(await files.read(["inside", "a.json"])).toEqual(no("link"));
});

onLinux(`a folder that is a link only while the file is opened leads nowhere${LINUX}`, async () => {
  const moments: string[] = [];
  const { files, top, outside, put } = fresh((moment) => {
    moments.push(moment);
    if (moment === "open") {
      renameSync(join(top, "stats"), join(top, "kept"));
      symlinkSync(outside, join(top, "stats"));
    }
    if (moment === "opened") {
      unlinkSync(join(top, "stats"));
      renameSync(join(top, "kept"), join(top, "stats"));
    }
  });
  put(["stats", "a.json"], "[]");
  expect(await files.read(["stats", "a.json"])).toEqual(no("outside"));
  expect(moments).toEqual(["open", "opened"]);
});

onLinux(`a file that is replaced right after it was opened still counts${LINUX}`, async () => {
  const { files, top, put } = fresh((moment) => moment === "opened" && unlinkSync(join(top, "a.json")));
  put(["a.json"], "[1]");
  expect(await files.read(["a.json"])).toMatchObject({ state: "read" });
});

onLinux(`four pipes do not hold up a password, a socket is not opened${LINUX}`, async () => {
  const { files, top } = fresh();
  const pipes = ["1", "2", "3", "4"].map((name) => join(top, name));
  execFileSync("mkfifo", pipes);
  const socket = createServer().listen(join(top, "socket"));
  await new Promise((done) => socket.once("listening", done));
  onTestFinished(() => void socket.close());
  try {
    const reads = pipes.map((_, i) => files.read([String(i + 1)]));
    // All four opens are on their way before it starts.
    await sleep(100);
    const password = new Promise((done) => scrypt("a", "b", 32, { N: 1024 }, () => done("hashed")));
    expect(await Promise.race([password, sleep(3000, "waits")])).toBe("hashed");
    expect(await Promise.all(reads)).toEqual(Array(4).fill(no("kind")));
    expect(await files.read(["socket"])).toEqual(no("kind"));
  } finally {
    // Lets go of whoever waits at them, or a failed test never ends.
    for (const pipe of pipes) closeSync(openSync(pipe, constants.O_RDWR | constants.O_NONBLOCK));
  }
});

onLinux(`no file stays open, however it ends${LINUX}`, async () => {
  const { files, put, top, outside, data } = fresh();
  put(["ok"], "[]");
  put(["big"], Buffer.alloc(2_000_000));
  symlinkSync(outside, join(top, "away"));
  execFileSync("mkfifo", [join(top, "pipe")]);
  const broken = serverFiles(data, "survival", (moment) => {
    if (moment !== "open") throw new Error("broken off");
  });
  const open = () => readdirSync("/proc/self/fd").length;
  const before = open();
  for (let i = 0; i < 10; i++) {
    for (const names of [["ok"], ["big"], ["away", "a.json"], ["pipe"], ["gone"]]) await files.read(names);
    await files.write("ok", "[]");
    for (const each of [() => broken.read(["ok"]), () => broken.write("ok", ""), () => broken.walkStopped(() => {}), () => files.walkStopped(() => Promise.reject(new Error("broken off")))]) await expect(each()).rejects.toThrow("broken off");
  }
  expect(open()).toBe(before);
});

test("a file over the limit is not read, not even in part", async () => {
  const chunks: string[] = [];
  const { files, put } = fresh((moment) => moment === "read" && chunks.push(moment));
  put(["big"], Buffer.alloc(2_000_000));
  put(["fits"], Buffer.alloc(MAX_FILE, 1));
  expect(await files.read(["big"])).toEqual(no("size"));
  expect(await files.read(["big"], 3_000_000)).toEqual(no("size"));
  expect(chunks).toEqual([]);
  expect(await files.read(["fits"])).toEqual({ state: "read", value: Buffer.alloc(MAX_FILE, 1) });
  expect(await files.read(["fits"], MAX_FILE - 1)).toEqual(no("size"));
});

test("a file that grows while it is read ends at the limit", async () => {
  let grown = 0;
  const { files, top, put } = fresh((moment) => {
    if (moment !== "read" || grown > 3_000_000) return;
    appendFileSync(join(top, "a"), Buffer.alloc(100_000));
    grown += 100_000;
  });
  put(["a"], "small");
  expect(await files.read(["a"])).toEqual(no("size"));
  expect(grown).toBeLessThan(2_000_000);
});

test("a file that grows by a byte each time does not fill the memory", async () => {
  let rounds = 0;
  let most = 0;
  const { files, top, put } = fresh((moment) => {
    if (moment !== "read" || rounds === 2000) return;
    rounds++;
    most = Math.max(most, process.memoryUsage().arrayBuffers);
    appendFileSync(join(top, "a"), "x");
  });
  put(["a"], "");
  const before = process.memoryUsage().arrayBuffers;
  expect(await files.read(["a"])).toEqual({ state: "read", value: Buffer.alloc(2000, "x") });
  expect(most - before).toBeLessThan(20_000_000);
});

test("many small files read at once take little memory", async () => {
  let most = 0;
  const { files, put } = fresh(() => (most = Math.max(most, process.memoryUsage().arrayBuffers)));
  put(["a"], "{}");
  const before = process.memoryUsage().arrayBuffers;
  await Promise.all(Array.from({ length: 200 }, () => files.read(["a"])));
  expect(most - before).toBeLessThan(20_000_000);
});

const name = (value: unknown) => (typeof value === "string" ? value : null);
test("JSON is read as a list or a map, __proto__ and constructor are only keys", async () => {
  const { files, put } = fresh();
  put(["list.json"], '\ufeff[\r\n"mira",\r\n"jonas"]\r\n');
  put(["map.json"], '{"__proto__":{"admin":true},"constructor":{"admin":false},"stats":{"__proto__":{"admin":true}}}');
  expect(await files.readList(["list.json"], name)).toEqual({ state: "read", value: ["mira", "jonas"] });
  const all = await files.readMap(["map.json"], (value, key) => (key === "stats" ? mapOf(value, (inner) => JSON.stringify(inner)) : JSON.stringify(value)));
  if (all.state !== "read") throw new Error(all.state);
  expect([...all.value]).toEqual([
    ["__proto__", '{"admin":true}'],
    ["constructor", '{"admin":false}'],
    ["stats", new Map([["__proto__", '{"admin":true}']])],
  ]);
  expect(all.value.get("toString")).toBeUndefined();
  expect(({} as { admin?: true }).admin).toBeUndefined();
});

test("broken, wrong or too many entries: not usable", async () => {
  const { files, put } = fresh();
  const bad = ["", "{", "null", "1", "{}", '["a",1]', "[".repeat(900_000), Buffer.from('["\xff"]', "latin1"), Buffer.from('\ufeff["a"]', "utf16le"), JSON.stringify(Array(MAX_ENTRIES + 1).fill("a"))];
  for (const [i, content] of bad.entries()) {
    put(["a.json"], content);
    expect([i, await files.readList(["a.json"], name)]).toEqual([i, no("content")]);
  }
  put(["a.json"], JSON.stringify(Array(MAX_ENTRIES).fill("a")));
  expect(await files.readList(["a.json"], name)).toMatchObject({ state: "read" });
  put(["a.json"], JSON.stringify(Object.fromEntries(Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => [`k${i}`, 1]))));
  expect(await files.readMap(["a.json"], any)).toEqual(no("content"));
  put(["a.json"], "[]");
  expect(await files.readMap(["a.json"], any)).toEqual(no("content"));
  expect(await files.readMap(["gone.json"], any)).toEqual({ state: "missing" });
  put(["a.json"], '["a",1,"b"]');
  expect(await files.readList(["a.json"], (value) => (value === 1 ? undefined : value))).toEqual({ state: "read", value: ["a", "b"] });
  expect(textOf(Buffer.from("\ufeffgr\u00fcn"))).toBe("gr\u00fcn");
});

test("writes a whole file with rights for nobody else, over the old one", async () => {
  const { files, top } = fresh();
  await files.write("server.properties", "a=1");
  await files.write("server.properties", "a=\u00fc");
  expect(readFileSync(join(top, "server.properties"), "utf8")).toBe("a=\u00fc");
  expect(readdirSync(top)).toEqual(["server.properties"]);
  if (linux) expect(statSync(join(top, "server.properties")).mode & 0o777).toBe(0o600);
  await expect(files.write("big", Buffer.alloc(MAX_FILE + 1))).rejects.toThrow(RangeError);
  expect(readdirSync(top)).toEqual(["server.properties"]);
});

withLinks(`a link in place of the target is replaced, the file behind it stays${LINKS}`, async () => {
  const { files, top, outside } = fresh();
  symlinkSync(join(outside, "a.json"), join(top, "whitelist.json"));
  await files.write("whitelist.json", "[]");
  expect(readFileSync(join(outside, "a.json"), "utf8")).toBe('["secret"]');
  expect(lstatSync(join(top, "whitelist.json")).isFile()).toBe(true);
  expect(readFileSync(join(top, "whitelist.json"), "utf8")).toBe("[]");
});

test("a write that breaks off leaves the old file whole and nothing behind", async () => {
  let breaks = false;
  const { files, top } = fresh((moment) => {
    if (!breaks || moment !== "rename") return;
    // The new one is there by then, complete.
    expect(readdirSync(top)).toHaveLength(2);
    throw new Error("broken off");
  });
  await files.write("a", "old");
  breaks = true;
  await expect(files.write("a", "new")).rejects.toThrow("broken off");
  expect(readFileSync(join(top, "a"), "utf8")).toBe("old");
  expect(readdirSync(top)).toEqual(["a"]);
  breaks = false;
  await files.write("a", "newer");
  expect(readFileSync(join(top, "a"), "utf8")).toBe("newer");
  mkdirSync(join(top, "folder"));
  await expect(files.write("folder", "x")).rejects.toEqual(problem("blocked"));
  await expect(files.remove("folder")).rejects.toEqual(problem("blocked"));
  expect(readdirSync(top)).toEqual(["a", "folder"]);
});

test("a new file that the server takes away before it is in place is blocked", async () => {
  let act = (at: string) => unlinkSync(at);
  const { files, top, put } = fresh((moment) => moment === "rename" && act(join(top, readdirSync(top).find((each) => each.startsWith(".specula-"))!)));
  put(["a"], "old");
  await expect(files.write("a", "new")).rejects.toEqual(problem("blocked"));
  expect(readFileSync(join(top, "a"), "utf8")).toBe("old");
  if (!linux) return;
  act = (at) => {
    unlinkSync(at);
    mkdirSync(at);
  };
  put(["full", "x"], "");
  // Over a file, and over a folder that is not empty.
  for (const target of ["a", "full"]) await expect(files.write(target, "new")).rejects.toEqual(problem("blocked"));
  expect(readFileSync(join(top, "a"), "utf8")).toBe("old");
});

test("a link to a folder in place of the target is never followed", async () => {
  const { files, top, outside } = fresh();
  linkFolder(outside, join(top, "a"));
  const write = files.write("a", "x");
  if (process.platform === "win32") await expect(write).rejects.toEqual(problem("blocked"));
  else await write;
  expect(readdirSync(top)).toEqual(["a"]);
  expect(await files.remove("a")).toBe(true);
  expect(readdirSync(outside)).toEqual(["a.json"]);
});

test("a written file is on the disk before it takes its place, one at a time over all servers", async () => {
  const { files, data, put } = fresh((moment) => steps.push(moment));
  put(["a"], "");
  const steps: string[] = [];
  const handle = await open(join(data, "servers", "survival", "a"));
  const proto = Object.getPrototypeOf(handle) as typeof handle;
  await handle.close();
  const { sync } = proto;
  onTestFinished(() => void (proto.sync = sync));
  let now = 0;
  proto.sync = async function (this: typeof handle) {
    steps.push(`sync ${++now}`);
    await sleep(20);
    await sync.call(this);
    now--;
  };
  await files.write("a", "1");
  expect(steps).toEqual(["sync 1", "rename"]);
  steps.length = 0;
  await Promise.all([files, ...Array.from({ length: 3 }, () => fresh().files)].map((each) => each.write("a", "1")));
  expect(steps.filter((step) => step !== "rename")).toEqual(Array(4).fill("sync 1"));
});

onLinux(`a server that closes its own folder is not a missing one${LINUX}`, async ({ skip }) => {
  if (process.getuid?.() === 0) skip("root can open it anyway");
  const { files, put, top } = fresh();
  put(["a"], "1");
  chmodSync(top, 0);
  onTestFinished(() => chmodSync(top, 0o700));
  expect(await files.read(["a"])).toEqual(no("unreadable"));
  for (const each of [() => files.write("a", ""), () => files.remove("a"), () => files.walkStopped(() => {})]) await expect(each()).rejects.toEqual(problem("closed"));
});

test("two writes at once run one after the other, over all handles of the server", async () => {
  let first = true;
  const pause: Pause = async (moment) => {
    if (moment !== "rename" || !first) return;
    first = false;
    await sleep(200);
  };
  const { files, data, top } = fresh(pause);
  const bytes = Buffer.from("first");
  const writes = [files.write("a", bytes), serverFiles(data, "survival").write("a", "last")];
  bytes.fill("x");
  await Promise.all(writes);
  expect(readFileSync(join(top, "a"), "utf8")).toBe("last");
  const after = [files.write("a", "again"), files.remove("a"), files.write("b", bytes)];
  await Promise.all(after);
  expect(readdirSync(top)).toEqual(["b"]);
});

test("the first write clears what a crash left, only files that are surely ours", async () => {
  const { files, put, top } = fresh();
  const own = (letter: string) => `.specula-${letter.repeat(32)}.tmp`;
  put([own("a")], "x");
  mkdirSync(join(top, own("b")));
  const others = [".specula-a.tmp", `x${own("a")}`, `${own("a")}.bak`, "a.tmp"];
  for (const other of others) put([other], "x");
  await files.write("a", "1");
  expect(readdirSync(top).sort()).toEqual([own("b"), ...others, "a"].sort());
  put([own("c")], "x");
  await files.write("a", "2");
  expect(existsSync(join(top, own("c")))).toBe(true);
});

test("a flood of files called like ours holds up the first write only shortly", async () => {
  const { files, put, top } = fresh();
  for (let i = 0; i < 1100; i++) put([`.specula-${String(i).padStart(32, "0")}.tmp`], "");
  await files.write("a", "1");
  expect(readdirSync(top)).toHaveLength(101);
});

test("deletes a file, of a link only the link", async () => {
  const { files, put, top, outside } = fresh();
  put(["a"], "x");
  expect(await files.remove("a")).toBe(true);
  expect(await files.remove("a")).toBe(false);
  if (canLink) {
    symlinkSync(join(outside, "a.json"), join(top, "a"));
    expect(await files.remove("a")).toBe(true);
  }
  expect(readdirSync(top)).toEqual([]);
  expect(existsSync(join(outside, "a.json"))).toBe(true);
});

test("walks every file with an open handle, links and pipes are left out", async () => {
  const { files, put, top, outside } = fresh();
  put(["a"], "1");
  put(["world", "region", "b"], "22");
  linkFolder(outside, join(top, "world", "away"));
  let leftOut = 1;
  if (canLink) leftOut = symlinkSync(join(outside, "a.json"), join(top, "link")) ?? 2;
  if (linux) {
    execFileSync("mkfifo", [join(top, "pipe")]);
    const socket = createServer().listen(join(top, "socket"));
    await new Promise((done) => socket.once("listening", done));
    onTestFinished(() => void socket.close());
    leftOut += 2;
    writeFileSync(Buffer.concat([Buffer.from(`${top}/`), Buffer.from([0xff, 10])]), "333");
    writeFileSync(join(top, "x".repeat(255)), "");
  }
  const seen: [string, number, string][] = [];
  const handles: { fd: number }[] = [];
  const walked = await files.walkStopped(async ({ names, size, handle }) => {
    handles.push(handle);
    // A stream closes it by itself, which is fine too.
    seen.push([names.map((each) => each.toString("latin1")).join("/"), size, await text(handle.createReadStream())]);
  });
  expect(seen.sort()).toEqual([["a", 1, "1"], ["world/region/b", 2, "22"], ...(linux ? [["x".repeat(255), 0, ""], ["\xff\n", 3, "333"]] : [])]);
  expect(walked).toEqual({ files: seen.length, leftOut, unreadable: 0 });
  expect(handles.map(({ fd }) => fd)).toEqual(handles.map(() => -1));
});

onLinux(`a walk says how much it could not read${LINUX}`, async () => {
  const { files, put, top } = fresh();
  put(["a"], "1");
  put(["closed"], "1");
  chmodSync(join(top, "closed"), 0);
  // Whoever is root can read it anyway.
  expect(await files.walkStopped(() => {})).toEqual(process.getuid?.() === 0 ? { files: 2, leftOut: 0, unreadable: 0 } : { files: 1, leftOut: 0, unreadable: 1 });
});

onLinux(`a walk goes on where the path gets too long${LINUX}`, async () => {
  const { files, put, top } = fresh();
  put(["a"], "1");
  // No path leads that far, so it steps into each one.
  execFileSync(process.execPath, ["-e", 'for (let i = 0; i < 20; i++) { fs.mkdirSync("n".repeat(255)); process.chdir("n".repeat(255)); }'], { cwd: top });
  onTestFinished(() => void execFileSync("rm", ["-r", "--", join(top, "n".repeat(255))]));
  expect(await files.walkStopped(() => {})).toEqual({ files: 1, leftOut: 0, unreadable: 1 });
});

test("a walk leaves out what a crash of ours left in the top folder", async () => {
  const { files, put } = fresh();
  const own = `.specula-${"a".repeat(32)}.tmp`;
  put([own], "x");
  put(["world", own], "1");
  const seen: string[] = [];
  expect(await files.walkStopped(({ names }) => seen.push(names.join("/")))).toEqual({ files: 1, leftOut: 1, unreadable: 0 });
  expect(seen).toEqual([`world/${own}`]);
});

test("a walk stops at too many entries, too many folders and when it is cancelled", async () => {
  const { files, put } = fresh();
  for (const each of ["a", "b", "c"]) put([each], each);
  const seen: unknown[] = [];
  const each = (file: unknown) => seen.push(file);
  await expect(files.walkStopped(each, { most: 2 })).rejects.toEqual(problem("tooMany"));
  expect(seen).toHaveLength(2);
  expect(await files.walkStopped(each, { most: 3 })).toMatchObject({ files: 3 });
  put([...Array<string>(64).fill("d"), "x"], "");
  expect(await files.walkStopped(each)).toMatchObject({ files: 4 });
  put([...Array<string>(70).fill("d"), "x"], "");
  await expect(files.walkStopped(each)).rejects.toEqual(problem("tooDeep"));
  const stop = new AbortController();
  seen.length = 0;
  await expect(files.walkStopped((file) => (each(file), stop.abort(new Error("enough"))), { signal: stop.signal })).rejects.toThrow("enough");
  expect(seen).toHaveLength(1);
  await expect(files.walkStopped(each, { signal: stop.signal })).rejects.toThrow("enough");
  expect(seen).toHaveLength(1);
  const last = fresh();
  last.put(["a"], "");
  const late = new AbortController();
  await expect(last.files.walkStopped(() => late.abort(new Error("enough")), { signal: late.signal })).rejects.toThrow("enough");
});

test("makes the folder of a new server once, and never again by itself", async () => {
  const data = join(base, "new");
  mkdirSync(data);
  const files = serverFiles(data, "survival");
  const all = [() => files.read(["a"]), () => files.readList(["a"], any), () => files.write("a", ""), () => files.remove("a"), () => files.walkStopped(() => {})];
  for (const each of all) await expect(each()).rejects.toEqual(problem("missing"));
  expect(existsSync(join(data, "servers"))).toBe(false);
  await files.create();
  if (linux) expect(statSync(join(data, "servers", "survival")).mode & 0o777).toBe(0o700);
  await expect(files.create()).rejects.toEqual(problem("taken"));
  await files.undoCreate();
  expect(hasServerFolder(data, "survival")).toBe(false);
  await files.create();
  await files.write("a", "1");
  // Never one with something in it.
  await files.undoCreate();
  expect((await files.read(["a"])).state).toBe("read");
  rmSync(join(data, "servers", "survival"), { recursive: true });
  for (const each of all) await expect(each()).rejects.toEqual(problem("missing"));
  linkFolder(data, join(data, "servers", "survival"));
  expect(hasServerFolder(data, "survival")).toBe(true);
  for (const each of all) await expect(each()).rejects.toEqual(problem("missing"));
  await expect(files.create()).rejects.toEqual(problem("taken"));
  expect(readdirSync(data)).toEqual(["servers"]);
});

test("no name leads elsewhere", async () => {
  const { files, data } = fresh();
  for (const id of ["", ".", "..", "a/b", "a\\b", "../a", "con", "nul", "a.", "a\0", "A", "-a", "a-", "a--b", "a\n", "a".repeat(51)]) expect(() => serverFiles(data, id)).toThrow(TypeError);
  // JSON can hold the last one, its bytes are "..".
  for (const bad of ["", ".", "..", "a/b", "a\\b", "/a", "a\0", "\0", [46, 46] as unknown as string]) {
    expect([bad, isFileName(bad, false), isFileName(bad, true)]).toEqual([bad, false, false]);
    await expect(files.read([bad])).rejects.toThrow(TypeError);
    await expect(files.read(["world", bad])).rejects.toThrow(TypeError);
    await expect(files.write(bad, "")).rejects.toThrow(TypeError);
    await expect(files.remove(bad)).rejects.toThrow(TypeError);
  }
  await expect(files.read([])).rejects.toThrow(TypeError);
  for (const special of ["con", "NUL", "nul.txt", "con .a", "com1", "LPT\u00b9.txt", "conin$", "a.", "a ", "a:b", "a?", "a\n", "a|b"]) expect([special, isFileName(special, true), isFileName(special, false)]).toEqual([special, false, true]);
  for (const fine of ["a", "..a", ".specula", "whitelist.json", "console.log", "com10", "gr\u00fcn", "a b"]) expect([fine, isFileName(fine, true)]).toEqual([fine, true]);
});

test("every id that a name can give is one, also of a server called con", () => {
  for (const name of ["Survival 2", "", "---", "__a__", "\u00c4\u00d6\u00dc \u2460", "x".repeat(99), "a ".repeat(40), "Con", "NUL", "com1"]) expect([name, isServerId(newServerId(name, (id) => !/-1\d$/.test(id)))]).toEqual([name, true]);
  expect(newServerId("Con", () => false)).toBe("con-2");
  expect(newServerId("Console", () => false)).toBe("console");
});

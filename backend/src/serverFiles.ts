import { randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { lstat, mkdir, open, opendir, realpath, rename, rmdir, unlink, type FileHandle } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isServerId } from "../../shared/newServer.ts";
import { codeOf, markOf, onLinux, openSafely, unusable, type Name, type NotUsed, type Pause } from "./openSafely.ts";

/** Everything that touches files below data/servers/<id> goes through here. A bad mod writes what it likes in there, at any moment. */

/** For a file that is read or written whole. */
export const MAX_FILE = 1_000_000;
export const MAX_ENTRIES = 10_000;
const MAX_WALK = 1_000_000;
const MAX_DEPTH = 64;
/** A crash leaves one file or two. A mod can make any number that look the same, and the first write waits for this. */
const MAX_CLEANED = 1000;

/** "taken": a new server found something in its place. "missing": the folder of a server is gone, it is never made again by itself. "closed": it is there, but the server took the rights from it. "blocked": a folder has the place of the file, or the server took the new file away before it was in place. "changed": not the file any more that the write was made from. The others: a walk that stopped. */
export class ServerFolderError extends Error {
  readonly problem: "taken" | "missing" | "closed" | "blocked" | "changed" | "tooMany" | "tooDeep";
  constructor(problem: ServerFolderError["problem"], id: string) {
    super(`The folder of the server ${id}: ${problem}.`);
    this.problem = problem;
  }
}

/** What a mod can do against a change. Windows says EPERM for a folder. The last three: the new file is gone, or something else lies there. */
const AGAINST = new Map<string | undefined, "closed" | "blocked">([
  ["EACCES", "closed"],
  ["EISDIR", "blocked"],
  ["EPERM", "blocked"],
  ["ENOENT", "blocked"],
  ["ENOTDIR", "blocked"],
  ["ENOTEMPTY", "blocked"],
]);

/** Whether it can be one name in a path. What Windows treats as special only counts there. */
export function isFileName(name: string, windows = process.platform === "win32") {
  // JSON can hold a list of numbers, which would become the bytes of a path.
  if (typeof name !== "string" || name === "" || name === "." || name === ".." || /[/\\\0]/.test(name)) return false;
  // eslint-disable-next-line no-control-regex
  return !windows || !(/[<>:"|?*\x01-\x1f]|[. ]$/.test(name) || /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[\d\u00b9\u00b2\u00b3]) *(\.|$)/i.test(name));
}

/** UTF-8 without the byte order mark, or null when it is none. */
export function textOf(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Checks one entry and gives back only what is known of it. null: the whole file does not count. undefined: only this entry is left out. */
export type Entry<K, T> = (value: unknown, key: K) => T | null | undefined;

/** An object with any keys, also one inside an entry. A Map, so a key such as __proto__ is only a key. */
export function mapOf<T>(data: unknown, entry: Entry<string, T>): Map<string, T> | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const keys = Object.keys(data);
  if (keys.length > MAX_ENTRIES) return null;
  const all = new Map<string, T>();
  for (const key of keys) {
    const value = entry((data as Record<string, unknown>)[key], key);
    if (value === null) return null;
    if (value !== undefined) all.set(key, value);
  }
  return all;
}
export function listOf<T>(data: unknown, entry: Entry<number, T>): T[] | null {
  if (!Array.isArray(data) || data.length > MAX_ENTRIES) return null;
  const all: T[] = [];
  for (const [i, each] of data.entries()) {
    const value = entry(each, i);
    if (value === null) return null;
    if (value !== undefined) all.push(value);
  }
  return all;
}

export type Read<T> = { state: "read"; value: T } | NotUsed;
/** Two marks are only ever compared, nothing is read out of one. */
export type Marked<T> = { file: Read<T>; mark: string };
/** names from the top folder down, handle is closed once the caller is done with it. */
export type WalkedFile = { names: Buffer[]; size: number; handle: FileHandle };
export type WalkedFolder = Omit<WalkedFile, "size">;
/** leftOut: links, pipes, sockets, devices, and what a crash of Specula left in the top folder. unreadable: files and folders that should be there but could not be opened. */
export type Walked = { files: number; leftOut: number; unreadable: number };

const ours = /^\.specula-[\da-f]{32}\.tmp$/;
const cleaned = new Set<string>();

/** Changes in one folder run one after the other, over all handles of it. */
const lanes = new Map<string, Promise<void>>();
function inTurn<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const mine = (lanes.get(folder) ?? Promise.resolve()).then(work);
  const end = mine.then(
    () => {},
    () => {},
  );
  lanes.set(folder, end);
  void end.then(() => lanes.get(folder) === end && lanes.delete(folder));
  return mine;
}

/** Windows refuses while someone else has the old file open. That one can write meanwhile, so check runs before each try. */
async function replace(from: string, to: string, check: () => Promise<void>) {
  for (let tries = 0; ; tries++) {
    await check();
    try {
      return await rename(from, to);
    } catch (error) {
      if (process.platform !== "win32" || tries === 10 || !["EPERM", "EACCES", "EBUSY"].includes(codeOf(error) ?? "")) throw error;
      await sleep(100);
    }
  }
}

/** Every byte of an open file, or null when there are more than max, also when it grows meanwhile. */
async function readAll(handle: FileHandle, expected: number, max: number, pause?: Pause) {
  // One that doubles when it is full: a file can grow by a byte each time, and many small ones are read at once.
  let all = Buffer.alloc(Math.min(expected + 1024, max + 1));
  for (let size = 0; size <= max; ) {
    if (size === all.length) all = Buffer.concat([all], Math.min(size * 2, max + 1));
    await pause?.("read");
    const { bytesRead } = await handle.read(all, size, all.length - size);
    if (!bytesRead) return all.subarray(0, size);
    size += bytesRead;
  }
  return null;
}

function folderOf(dataDir: string, id: string) {
  if (!isServerId(id)) throw new TypeError("Not an id of a server.");
  return join(resolve(dataDir), "servers", id);
}

/** How many bytes a folder takes on the disk with all in it, 0 without one. Links count themselves and are never followed. One file call at a time: four would hold all of Node's threads, and passwords need one. Of one with very many files it is only a part. Throws the reason of the signal. */
export async function folderSize(folder: string, signal: AbortSignal, pause?: Pause): Promise<number> {
  const stats = await lstat(folder).catch(() => null);
  if (!stats?.isDirectory()) return 0;
  const top = await realpath(folder);
  let bytes = 0;
  let seen = 0;
  async function walk(names: Name[]) {
    const opened = await openSafely(top, names, pause, Math.max(0, names.length - 1));
    if (opened.state !== "open") return;
    try {
      if (!opened.folder) return;
      await pause?.("read");
      // Through what is open, so that a folder swapped for a link leads nowhere else.
      const at = onLinux ? `/proc/self/fd/${opened.handle.fd}` : join(top, ...names.map(String));
      for await (const { name } of await opendir(at, { encoding: (onLinux ? "buffer" : "utf8") as BufferEncoding })) {
        signal.throwIfAborted();
        if (++seen > MAX_WALK) return;
        const entry = await lstat(onLinux ? Buffer.concat([Buffer.from(`${at}/`), name as unknown as Buffer]) : join(at, name)).catch(() => null);
        bytes += (entry?.blocks ?? 0) * 512;
        if (entry?.isDirectory() && names.length < MAX_DEPTH) await walk([...names, name]);
      }
    } catch (error) {
      // Such as a folder that is gone again. What could be counted counts.
      signal.throwIfAborted();
      if (!codeOf(error)) throw error;
    } finally {
      await opened.handle.close();
    }
  }
  signal.throwIfAborted();
  await walk([]);
  return bytes;
}

/** Whether anything has the place of this server's folder. */
export const hasServerFolder = (dataDir: string, id: string) => lstatSync(folderOf(dataDir, id), { throwIfNoEntry: false }) !== undefined;

/** The files of one server. Names that isFileName refuses throw: check what someone typed before. When the server's own folder is gone, everything throws a ServerFolderError. */
export function serverFiles(dataDir: string, id: string, pause?: Pause) {
  const folder = folderOf(dataDir, id);

  /** Its real path. The server cannot swap this one, so looking first is enough. */
  async function root() {
    const stats = await lstat(folder).catch((error: unknown) => {
      if (codeOf(error) === "ENOENT") return null;
      throw error;
    });
    if (!stats?.isDirectory()) throw new ServerFolderError("missing", id);
    return realpath(folder);
  }
  function checked(name: string) {
    if (!isFileName(name)) throw new TypeError("Not a name of a file.");
    return name;
  }

  /** Files that a crash of Specula left. Only the first write after its start does this. */
  async function cleanUp(top: string) {
    if (cleaned.has(folder)) return;
    let seen = 0;
    for await (const { name } of await opendir(top)) {
      if (++seen > MAX_CLEANED) break;
      // It can be a folder that a mod called so.
      if (ours.test(name)) await unlink(join(top, name)).catch(() => {});
    }
    cleaned.add(folder);
  }

  /** A change in the top folder, after those that came before it. */
  const change = <T>(work: (top: string) => Promise<T>) =>
    inTurn(folder, async () => {
      const top = await root();
      return work(top).catch((error: unknown) => {
        const problem = AGAINST.get(codeOf(error));
        throw problem ? new ServerFolderError(problem, id) : error;
      });
    });

  async function openFile(names: string[]) {
    if (!names.length) throw new TypeError("No name of a file.");
    const opened = await openSafely(await root(), names.map(checked), pause);
    return opened.state === "open" ? opened : { ...opened, mark: opened.state === "missing" ? "missing" : opened.why };
  }

  /** The mark is from before the first byte: a change while it is read gives another one. */
  async function readMarked(names: string[], max = MAX_FILE): Promise<Marked<Buffer>> {
    const { mark, ...opened } = await openFile(names);
    if (opened.state !== "open") return { file: opened, mark };
    try {
      if (opened.folder) return { file: unusable("kind"), mark };
      const value = opened.size > max ? null : await readAll(opened.handle, opened.size, max, pause);
      return { file: value ? { state: "read", value } : unusable("size"), mark };
    } finally {
      await opened.handle.close();
    }
  }
  /** At most max bytes, never more than MAX_FILE. */
  const read = async (names: string[], max = MAX_FILE) => (await readMarked(names, Math.min(max, MAX_FILE))).file;
  async function markOfFile(names: string[]) {
    const opened = await openFile(names);
    if (opened.state === "open") await opened.handle.close();
    return opened.mark;
  }

  function jsonOf<T>(file: Read<Buffer>, shape: (data: unknown) => T | null): Read<T> {
    if (file.state !== "read") return file;
    let data: unknown;
    try {
      data = JSON.parse(textOf(file.value) ?? "");
    } catch {
      return unusable("content");
    }
    const value = shape(data);
    return value === null ? unusable("content") : { state: "read", value };
  }

  return {
    /** Makes the folder of a new server, open to nobody else. Throws "taken" when anything is there. */
    async create() {
      const own = { mode: 0o700 };
      await mkdir(join(folder, ".."), own).catch((error: unknown) => {
        if (codeOf(error) !== "EEXIST") throw error;
      });
      await mkdir(folder, own).catch((error: unknown) => {
        throw codeOf(error) === "EEXIST" ? new ServerFolderError("taken", id) : error;
      });
    },

    /** Takes back what create made, for one that was not added in the end. Only while it is empty. */
    undoCreate: () => rmdir(folder).catch(() => {}),

    read,
    readMarked,
    /** A JSON array, such as whitelist.json. When it is not usable, keep the values from before. */
    readList: async <T>(names: string[], entry: Entry<number, T>) => jsonOf(await read(names), (data) => listOf(data, entry)),
    /** The same, with the mark of exactly the file that was read. max can be more than MAX_FILE. */
    async readMarkedList<T>(names: string[], entry: Entry<number, T>, max?: number): Promise<Marked<T[]>> {
      const { file, mark } = await readMarked(names, max);
      return { file: jsonOf(file, (data) => listOf(data, entry)), mark };
    },
    /** A JSON object, such as the stats of a player. */
    readMap: async <T>(names: string[], entry: Entry<string, T>) => jsonOf(await read(names), (data) => mapOf(data, entry)),

    /** A cheap look whether a file is still the one that was read or written, without reading it. */
    mark: markOfFile,

    /** Puts a whole file into the top folder, also while the server runs. A link in its place is replaced, what it points to stays as it is (Windows: a link to a folder is "blocked"). Throws "closed" or "blocked" when the server is in the way. Gives the mark of the new file. was: the mark of the one it was made from, another one there throws "changed". */
    async write(name: string, data: string | Uint8Array, { max = MAX_FILE, was }: { max?: number; was?: string } = {}): Promise<string> {
      checked(name);
      const bytes = Buffer.from(data as Uint8Array);
      if (bytes.length > max) throw new RangeError("Too large to be read again.");
      return change(async (top) => {
        await cleanUp(top);
        const fresh = join(top, `.specula-${randomBytes(16).toString("hex")}.tmp`);
        const handle = await open(fresh, "wx", 0o600);
        try {
          let mark: string;
          try {
            await handle.writeFile(bytes);
            // One at a time for all servers: on a slow disk each holds one of Node's four threads, and passwords need one.
            await inTurn("sync", () => handle.sync());
            mark = markOf(await handle.stat({ bigint: true }));
          } finally {
            await handle.close();
          }
          await pause?.("rename");
          await replace(fresh, join(top, name), async () => {
            if (was !== undefined && (await markOfFile([name])) !== was) throw new ServerFolderError("changed", id);
          });
          return mark;
        } catch (error) {
          await unlink(fresh).catch(() => {});
          throw error;
        }
      });
    },

    /** Deletes a file in the top folder, of a link only the link. False when there was none. Throws like write. */
    async remove(name: string): Promise<boolean> {
      checked(name);
      return change(async (top) => {
        try {
          await unlink(join(top, name));
          return true;
        } catch (error) {
          if (codeOf(error) !== "ENOENT") throw error;
          return false;
        }
      });
    },

    /** ONLY while Docker says that this server does not run: every file in its folder, one at a time, such as for a backup. Never open one by its name, use the handle. into: hears of each folder before what is in it, false leaves that out. Throws "closed", "tooMany" or "tooDeep", or the reason of the signal. */
    async walkStopped(each: (file: WalkedFile) => unknown, { signal, most = MAX_WALK, into }: { signal?: AbortSignal; most?: number; into?: (folder: WalkedFolder) => unknown } = {}): Promise<Walked> {
      const top = await root();
      const walked: Walked = { files: 0, leftOut: 0, unreadable: 0 };
      let seen = 0;

      async function walk(names: Name[], via: FileHandle) {
        if (names.length > MAX_DEPTH) throw new ServerFolderError("tooDeep", id);
        // As bytes on Linux, where a name can be anything.
        const entries = await opendir(onLinux ? `/proc/self/fd/${via.fd}` : join(top, ...names.map(String)), { encoding: (onLinux ? "buffer" : "utf8") as BufferEncoding });
        for await (const entry of entries) {
          signal?.throwIfAborted();
          if (++seen > most) throw new ServerFolderError("tooMany", id);
          if (!names.length && ours.test(String(entry.name))) {
            walked.leftOut++;
            continue;
          }
          const inner = [...names, entry.name as Name];
          const opened = await openSafely(top, inner, pause, names.length);
          if (opened.state !== "open") {
            walked[opened.state === "missing" || opened.why === "unreadable" ? "unreadable" : "leftOut"]++;
            continue;
          }
          const { handle, size } = opened;
          try {
            const names = inner.map((name) => Buffer.from(name));
            if (!opened.folder) {
              walked.files++;
              await each({ names, size, handle });
            } else if ((await into?.({ names, handle })) !== false) await walk(inner, handle);
          } finally {
            await handle.close();
          }
        }
      }

      signal?.throwIfAborted();
      const opened = await openSafely(top, []);
      if (opened.state !== "open") throw new ServerFolderError(opened.state === "missing" ? "missing" : "closed", id);
      try {
        await walk([], opened.handle);
      } finally {
        await opened.handle.close();
      }
      // It can come during the last file.
      signal?.throwIfAborted();
      return walked;
    },
  };
}

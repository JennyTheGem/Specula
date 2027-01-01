import { constants, type BigIntStats } from "node:fs";
import { lstat, open, readlink, type FileHandle } from "node:fs/promises";
import { join, sep } from "node:path";

/** Why something in a server's folder is not used. "link": it is one, or one lies on the way. "outside": that one leads out of the folder. "kind": a folder, pipe, socket or device. "content": not what was asked for. */
export type Unusable = "link" | "outside" | "kind" | "unreadable" | "size" | "content";
export type NotUsed = { state: "missing" } | { state: "unusable"; why: Unusable };
export type Opened = { state: "open"; handle: FileHandle; size: number; folder: boolean; mark: string };

/** Bytes for a name on Linux that is no UTF-8. */
export type Name = string | Buffer;

/** Stops at these moments, so that a test can do in a fixed order what a bad mod does. Only tests give it. */
export type Pause = (moment: "open" | "opened" | "read" | "rename") => unknown;

export const unusable = (why: Unusable): NotUsed => ({ state: "unusable", why });

export const onLinux = process.platform === "linux";
// Windows has none of the last two. Without O_NONBLOCK a pipe waits for ever, and four of them stop all of Node's file and password work.
const FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

const REASONS = new Map<string | undefined, NotUsed>([
  ["ENOENT", { state: "missing" }],
  ["ELOOP", unusable("link")],
  ["ENOTDIR", unusable("kind")],
  ["ENXIO", unusable("kind")],
  ["ENODEV", unusable("kind")],
  // EBUSY: on Windows another program has it for itself.
  ...["EACCES", "EPERM", "EBUSY", "EAGAIN", "ENAMETOOLONG"].map((code) => [code, unusable("unreadable")] as [string, NotUsed]),
]);
export const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;

/** Another one once the file was changed or replaced. Exact numbers: an id on Windows can be larger than a number holds. */
export const markOf = ({ size, mtimeNs, ino }: BigIntStats) => `${size}-${mtimeNs}-${ino}`;

const pathTo = (from: string, names: Name[]) => (names.every((name) => typeof name === "string") ? join(from, ...names) : Buffer.concat([from, ...names].flatMap((part, i) => [Buffer.from(i ? sep : ""), Buffer.from(part)])));

/** Where the open file really is. A file that was deleted since then has a word behind it. */
async function whereIs(handle: FileHandle, root: string, names: Name[]): Promise<Unusable | null> {
  const real = await readlink(`/proc/self/fd/${handle.fd}`, { encoding: "buffer" });
  const wanted = Buffer.from(pathTo(root, names));
  if (real.equals(wanted) || real.equals(Buffer.concat([wanted, Buffer.from(" (deleted)")]))) return null;
  const inside = Buffer.from(root + sep);
  return real.subarray(0, inside.length).equals(inside) ? "link" : "outside";
}

/**
 * The only way to open what lies in a server's folder: a mod can change all of it at any moment. root is the real path of that folder, names lead down from it.
 * On Linux it opens first and checks what is open, never the name again. Elsewhere, only for developing, it looks at each part before, without the first ones that a walk has looked at (seen).
 * The caller closes the handle.
 */
export async function openSafely(root: string, names: Name[], pause?: Pause, seen = 0): Promise<Opened | NotUsed> {
  let handle: FileHandle | undefined;
  try {
    if (!onLinux) for (let i = seen + 1; i <= names.length; i++) if ((await lstat(pathTo(root, names.slice(0, i)))).isSymbolicLink()) return unusable("link");
    await pause?.("open");
    handle = await open(pathTo(root, names), FLAGS);
    await pause?.("opened");
    const stats = await handle.stat({ bigint: true });
    const why = !stats.isFile() && !stats.isDirectory() ? "kind" : onLinux ? await whereIs(handle, root, names) : null;
    if (!why) return { state: "open", handle, size: Number(stats.size), folder: stats.isDirectory(), mark: markOf(stats) };
    await handle.close();
    return unusable(why);
  } catch (error) {
    await handle?.close();
    // Anything else, such as too many open files, is trouble of the machine and says nothing about this one.
    const reason = REASONS.get(codeOf(error));
    if (!reason) throw error;
    return reason;
  }
}

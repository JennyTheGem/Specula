import { statfsSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import type { DiskLevel } from "../../shared/server.ts";
import { Refusal } from "./http/errors.ts";
import type { Clock } from "./parts.ts";
import { dropReserve, makeReserve, RESERVE_SIZE, reserveSize } from "./reserve.ts";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
/** All limits of the disk, in bytes. low, stop and full: under it that level begins. keep: what anything new has to leave free. server: what the files and the first world of a new server take, a guess. image: a new one of Minecraft, the biggest has 1.35 GB. files: fewer free ones count as under stop, since millions of empty files fill a disk too. lastFiles: with fewer a start gives those of the reserve back. */
export const LIMITS = { low: 5 * GB, keep: 2 * GB, stop: GB, full: 50 * MB, server: GB / 2, image: 1.5 * GB, files: 100_000, lastFiles: 10 };
/** A change of the free space by less is not told. */
const STEP = 100 * MB;

/** What is left. files is Infinity on a disk without such a limit. */
export type Room = { free: number; files: number };
export type DiskChange = { level: DiskLevel; /** null at the first look. */ before: DiskLevel | null };

export type Disk = {
  level(): DiskLevel;
  /** True until 2 GB are free again: servers stop, and none starts. */
  isShort(): boolean;
  /** Free bytes at the last look, null before the first one. */
  free(): number | null;
  /** Whether something of this size can be written and enough stays free. missing: how many bytes more it needs, 0 when it is something else, such as too few free files. */
  fits(bytes: number): { fits: true } | { fits: false; missing: number };
  /** Hears of another level, and when the free space is another one. */
  onChange(listener: (change: DiskChange) => void): void;
  /** Stops all servers when the disk is full, before the reserve goes: they would fill that too. Comes back once they stand still, null when none runs. */
  beforeFull(stopAll: () => Promise<unknown> | null): void;
  /** Once the first look is over, or takes too long. At once when nobody looks. */
  looked(): Promise<void>;
  /** Takes the error of any write. When it says that the disk is full, it counts as full at once, unless 2 GB are free: then only one folder has no room, and that stops nobody else's server. */
  failed(error: unknown): void;
  begin(): void;
  close(): void;
};

/** Tests give these. longest: the reserve goes after this time, whatever still runs. Docker kills a server that does not end within 190 seconds. quiet: how long after a failed write no reserve is made, and it counts as full when nobody can tell, patience: how long a look may take before the log says so. lookNow: for a write that failed. */
export type DiskOptions = { every?: number; patience?: number; longest?: number; quiet?: number; size?: number; steady?: Clock; look?: (path: string) => Promise<Stats>; lookNow?: (path: string) => Stats };
type Stats = Record<"bsize" | "blocks" | "bavail" | "files" | "ffree", number>;

const isFull = (error: unknown) => ["SQLITE_FULL", "ENOSPC"].includes((error as NodeJS.ErrnoException | null)?.code ?? "");
const isShort = (level: DiskLevel) => level === "stop" || level === "full";
function roomOf({ bsize, blocks, bavail, files, ffree }: Stats): Room {
  if (!blocks) throw new Error("the disk does not say its size");
  return { free: bsize * bavail, files: files ? ffree : Infinity };
}

/** A level ends only past the next higher limit, so that nothing flips to and fro. low has none above it. */
export function levelOf({ free, files }: Room, before: DiskLevel): DiskLevel {
  if (free < LIMITS.full || (before === "full" && free < LIMITS.stop)) return "full";
  const stopped = isShort(before);
  if (free < (stopped ? LIMITS.keep : LIMITS.stop) || files < LIMITS.files * (stopped ? 2 : 1)) return "stop";
  return free < LIMITS.low ? "low" : "fine";
}

/** Before anything new of this size is written. Throws a Refusal that says how much is missing. */
export function needRoom(disk: Disk, bytes: number) {
  const room = disk.fits(bytes);
  if (!room.fits) throw new Refusal("noRoom", undefined, undefined, room.missing);
}

/** Whether so much is free, before anyone looks at the disk. Gives the reserve back when that makes it enough, and only then. Nobody can tell: yes, or Specula would never start. */
export function canFree(dataDir: string, bytes: number, look: (path: string) => Stats = statfsSync) {
  let free: number;
  try {
    ({ free } = roomOf(look(dataDir)));
  } catch {
    return true;
  }
  return free >= bytes || (free + reserveSize(dataDir) >= bytes && dropReserve(dataDir));
}

/** Before anything else at a start: on a full disk the database cannot even be opened. */
export function makeRoom(dataDir: string, look: (path: string) => Stats = statfsSync) {
  try {
    const { bsize, blocks, bavail, files, ffree } = look(dataDir);
    if (blocks && (bsize * bavail < LIMITS.full || (files > 0 && ffree < LIMITS.lastFiles))) dropReserve(dataDir);
  } catch {
    // Such as no folder yet. What is wrong with it shows right after this.
  }
}

/** Once more without the reserve, when the disk was full. */
export function withRoom<T>(dataDir: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (!isFull(error) || !dropReserve(dataDir)) throw error;
    return work();
  }
}

/** Watches the disk of the data folder and keeps the reserve there. */
export function createDisk(dataDir: string, { every = 10_000, patience = 30_000, longest = 200_000, quiet = 600_000, size = RESERVE_SIZE, steady = () => performance.now(), look: ask = statfs, lookNow = statfsSync }: DiskOptions = {}): Disk {
  const listeners: ((change: DiskChange) => void)[] = [];
  const said = new Set<string>();
  let level: DiskLevel = "fine";
  let room: Room | null = null;
  let told: { level: DiskLevel; step: number } | null = null;
  let timer: NodeJS.Timeout | undefined;
  let looking = false;
  let closed = false;
  let failures = 0;
  let failedAt = -Infinity;
  /** Full only because a write failed, no look since has said anything. */
  let unsure = false;
  let making: AbortController | undefined;
  let stopAll: () => Promise<unknown> | null = () => null;
  /** Until the servers stand still. */
  let stopping: Promise<void> | null = null;
  let first = Promise.resolve();

  const sayOnce = (what: string, error?: unknown) => {
    if (said.has(what) || closed) return;
    said.add(what);
    console.error(...[what, error].filter(Boolean));
  };

  function giveBack() {
    try {
      dropReserve(dataDir);
    } catch (error) {
      sayOnce("The reserve for a full disk cannot be deleted:", error);
    }
  }

  /** isNew: it was not full before. */
  function makeWay(isNew: boolean) {
    making?.abort();
    let stops: Promise<unknown> | null = null;
    try {
      if (isNew) stops = stopAll();
    } catch (error) {
      sayOnce("The servers cannot be stopped for a full disk:", error);
    }
    if (!stops) return stopping ? undefined : giveBack();
    const mine = Promise.race([stops.catch(() => {}), sleep(longest, undefined, { ref: false })]).then(() => {
      if (stopping !== mine) return;
      stopping = null;
      // There can be room again.
      if (level === "full" && !closed) giveBack();
    });
    stopping = mine;
  }

  function enter(next: DiskLevel) {
    const before = told && level;
    level = next;
    if (level === "full") {
      if (before !== "full") console.error("The disk with the data of Specula is full. All servers stop, then its reserve is deleted, so that an admin can sign in and make room.");
      makeWay(before !== "full");
    }
    const step = Math.round((room?.free ?? 0) / STEP);
    if (told && told.level === level && told.step === step) return;
    told = { level, step };
    for (const listener of listeners) {
      try {
        listener({ level, before });
      } catch (error) {
        process.emitWarning(error instanceof Error ? error : String(error));
      }
    }
  }

  async function keepReserve() {
    // Not when it would bring the disk below a limit.
    if (making || !room || !disk.fits(size).fits || (room.free >= LIMITS.low && room.free - size < LIMITS.low) || steady() - failedAt < quiet) return;
    const { signal } = (making = new AbortController());
    try {
      await makeReserve(dataDir, signal, size);
    } catch (error) {
      disk.failed(error);
      if (!signal.aborted) sayOnce("The reserve for a full disk cannot be made:", error);
    } finally {
      making = undefined;
    }
  }

  async function look() {
    // One that hangs holds a thread, a second one would take the next.
    if (looking) return;
    looking = true;
    const failuresBefore = failures;
    const late = setTimeout(sayOnce, patience, "The free space of the data folder cannot be read: no answer.").unref();
    try {
      const now = roomOf(await ask(dataDir));
      // A write that failed meanwhile knows better.
      if (closed || failures !== failuresBefore) return;
      room = now;
      unsure = false;
      enter(levelOf(room, level));
      void keepReserve();
    } catch (error) {
      sayOnce("The free space of the data folder cannot be read:", error);
    } finally {
      clearTimeout(late);
      looking = false;
    }
  }

  /** When no look works any more, no server would ever start again. */
  function letGo() {
    if (!unsure || steady() - failedAt < quiet) return;
    unsure = false;
    enter(room ? levelOf(room, "fine") : "fine");
  }

  /** Nobody can tell: no. */
  function hasRoom() {
    try {
      return !isShort(levelOf(roomOf(lookNow(dataDir)), "stop"));
    } catch {
      return false;
    }
  }

  const disk: Disk = {
    level: () => level,
    isShort: () => isShort(level),
    free: () => room && room.free,
    fits(bytes) {
      const missing = room ? bytes + LIMITS.keep - room.free : 0;
      if (missing <= 0 && !disk.isShort()) return { fits: true };
      return { fits: false, missing: Math.max(0, missing) };
    },
    onChange: (listener) => void listeners.push(listener),
    beforeFull: (work) => void (stopAll = work),
    looked: () => first,
    failed(error) {
      if (!isFull(error) || closed) return;
      failedAt = steady();
      if (hasRoom()) return sayOnce("A write found no room although the disk has some, so no server stops:", error);
      failures++;
      unsure = true;
      enter("full");
    },
    begin() {
      if (timer || closed) return;
      timer = setInterval(() => {
        letGo();
        void look();
      }, every).unref();
      first = Promise.race([look(), sleep(patience, undefined, { ref: false })]);
    },
    close() {
      closed = true;
      clearInterval(timer);
      making?.abort();
    },
  };
  return disk;
}

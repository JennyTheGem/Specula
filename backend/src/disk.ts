import { statfsSync } from "node:fs";
import { statfs } from "node:fs/promises";
import type { DiskLevel } from "../../shared/server.ts";
import type { Clock } from "./parts.ts";
import { dropReserve, makeReserve, RESERVE_SIZE } from "./reserve.ts";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
/** All limits of the disk, in bytes. low, stop and full: under it that level begins. keep: what anything new has to leave free. files: fewer free ones count as under stop, since millions of empty files fill a disk too. */
export const LIMITS = { low: 5 * GB, keep: 2 * GB, stop: GB, full: 50 * MB, files: 100_000 };
/** A change of the free space by less is not told. */
const STEP = 100 * MB;

/** What is left. files is Infinity on a disk without such a limit. */
export type Room = { free: number; files: number };
export type DiskChange = { level: DiskLevel; /** null at the first look. */ before: DiskLevel | null };

export type Disk = {
  level(): DiskLevel;
  /** Free bytes at the last look, null before the first one. */
  free(): number | null;
  /** Whether something of this size can be written and enough stays free. missing: how many bytes more it needs, 0 when it is something else, such as too few free files. */
  fits(bytes: number): { fits: true } | { fits: false; missing: number };
  /** Hears of another level, and when the free space is another one. */
  onChange(listener: (change: DiskChange) => void): void;
  /** Takes the error of any write. When it says that the disk is full, it counts as full at once. Others are ignored. */
  failed(error: unknown): void;
  begin(): void;
  close(): void;
};

/** Tests give these. quiet: how long after a failed write no reserve is made, patience: how long a look may take before the log says so. */
export type DiskOptions = { every?: number; patience?: number; quiet?: number; size?: number; steady?: Clock; look?: (path: string) => Promise<Stats> };
type Stats = Record<"bsize" | "blocks" | "bavail" | "files" | "ffree", number>;

const isFull = (error: unknown) => ["SQLITE_FULL", "ENOSPC"].includes((error as NodeJS.ErrnoException | null)?.code ?? "");

/** A level ends only past the next higher limit, so that nothing flips to and fro. low has none above it. */
export function levelOf({ free, files }: Room, before: DiskLevel): DiskLevel {
  if (free < LIMITS.full || (before === "full" && free < LIMITS.stop)) return "full";
  const stopped = before === "stop" || before === "full";
  if (free < (stopped ? LIMITS.keep : LIMITS.stop) || files < LIMITS.files * (stopped ? 2 : 1)) return "stop";
  return free < LIMITS.low ? "low" : "fine";
}

/** Before anything else at a start: on a full disk the database cannot even be opened. */
export function makeRoom(dataDir: string, look: (path: string) => Stats = statfsSync) {
  try {
    const { bsize, blocks, bavail } = look(dataDir);
    if (blocks && bsize * bavail < LIMITS.full) dropReserve(dataDir);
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
export function createDisk(dataDir: string, { every = 10_000, patience = 30_000, quiet = 600_000, size = RESERVE_SIZE, steady = () => performance.now(), look: ask = statfs }: DiskOptions = {}): Disk {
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
  let making: AbortController | undefined;

  const sayOnce = (what: string, error?: unknown) => {
    if (said.has(what) || closed) return;
    said.add(what);
    console.error(...[what, error].filter(Boolean));
  };

  function giveBack() {
    making?.abort();
    try {
      dropReserve(dataDir);
    } catch (error) {
      sayOnce("The reserve for a full disk cannot be deleted:", error);
    }
  }

  function enter(next: DiskLevel) {
    const before = told && level;
    level = next;
    if (level === "full") {
      if (before !== "full") console.error("The disk with the data of Specula is full. Its reserve is deleted, so that an admin can sign in and make room.");
      giveBack();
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
      const { bsize, blocks, bavail, files, ffree } = await ask(dataDir);
      if (!blocks) throw new Error("the disk does not say its size");
      // A write that failed meanwhile knows better.
      if (closed || failures !== failuresBefore) return;
      room = { free: bsize * bavail, files: files ? ffree : Infinity };
      enter(levelOf(room, level));
      void keepReserve();
    } catch (error) {
      sayOnce("The free space of the data folder cannot be read:", error);
    } finally {
      clearTimeout(late);
      looking = false;
    }
  }

  const disk: Disk = {
    level: () => level,
    free: () => room && room.free,
    fits(bytes) {
      const missing = room ? bytes + LIMITS.keep - room.free : 0;
      if (missing <= 0 && level !== "stop" && level !== "full") return { fits: true };
      return { fits: false, missing: Math.max(0, missing) };
    },
    onChange: (listener) => void listeners.push(listener),
    failed(error) {
      if (!isFull(error) || closed) return;
      failures++;
      failedAt = steady();
      enter("full");
    },
    begin() {
      if (timer || closed) return;
      timer = setInterval(look, every).unref();
      void look();
    },
    close() {
      closed = true;
      clearInterval(timer);
      making?.abort();
    },
  };
  return disk;
}

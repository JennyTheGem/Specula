// Specula's copies of its own database, see "Own database" in docs/agents/servers.md.
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";
import type { CopyProblem } from "../../shared/server.ts";
import type { ActivityLog } from "./activity.ts";
import type { Sessions } from "./auth/sessions.ts";
import { StartError, type Config } from "./config.ts";
import type { Db } from "./db.ts";
import { canFree, withRoom, type Disk } from "./disk.ts";
import type { Live } from "./live.ts";
import type { Clock } from "./parts.ts";

export const COPY_FOLDER = "own-backups";
export const BEFORE_UPDATE = "specula-before-update.db";
const MOST = 7;
const DAY = 86_400_000;
const MB = 1024 ** 2;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** What becomes of each table in a copy. A new table needs its line, a test looks for it. Only keep stays. door: it lets someone in, npm run end-sessions empties those too. twice: it would be sent or done a second time once the copy is put back. */
export const IN_COPY: Record<string, "keep" | "door" | "twice"> = {
  accounts: "keep",
  owner: "keep",
  servers: "keep",
  roles: "keep",
  settings: "keep",
  commands: "keep",
  callsOff: "keep",
  eula: "keep",
  activity: "keep",
  bot: "keep",
  // Without it the bot would never delete a channel it made.
  botChannels: "keep",
  skins: "keep",
  whitelist: "keep",
  // Without it the guests in the game's file would count as the whitelist.
  maintenance: "keep",
  operators: "keep",
  bans: "keep",
  seenPlayers: "keep",
  playHours: "keep",
  visits: "keep",
  discordNames: "keep",
  // They keep people out.
  declines: "keep",
  // Locked with the key in .env. Those of a two-factor setup go with its row.
  secrets: "keep",
  // Without them everyone could sign in with the password alone.
  twoFactor: "keep",
  recoveryCodes: "keep",
  // Nothing happens with one until someone of the team decides.
  joinRequests: "keep",
  // Only its rows know which backup may be broken and which ones Specula made itself. The next start fits them to the files.
  backups: "keep",

  sessions: "door",
  knownBrowsers: "door",
  tickets: "door",
  twoFactorSetups: "door",
  setupCode: "door",
  setupBrowsers: "door",
  joinLinks: "door",
  // Each has the token of its page.
  joinAnswers: "door",
  // They went out meanwhile, and would again.
  playerMessages: "twice",
  // What is in here is taken back at the next start, and by then that ban counts.
  banTries: "twice",
};

export class CopyError extends Error {
  problem: CopyProblem;
  /** That of the cause, so that withRoom sees a full disk. */
  code?: string;
  constructor(problem: CopyProblem, cause?: unknown) {
    super(cause instanceof Error ? cause.message : problem, { cause });
    this.problem = problem;
    this.code = (cause as { code?: string } | undefined)?.code;
  }
}
const PROBLEMS: [CopyProblem, RegExp][] = [
  ["full", /^(ENOSPC|EDQUOT|SQLITE_FULL)/],
  ["folder", /^(EACCES|EPERM|EROFS|ENOENT|ENOTDIR|EEXIST|EISDIR|SQLITE_CANTOPEN|SQLITE_READONLY|SQLITE_PERM)/],
  ["broken", /^(SQLITE_CORRUPT|SQLITE_NOTADB)/],
];
export const problemOf = (error: unknown) => {
  const { code = "" } = error as { code?: string };
  return PROBLEMS.find(([, codes]) => codes.test(code))?.[0] ?? "unknown";
};

export const tablesOf = (db: Db) => new Set(db.prepare<[], string>("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all());
/** Deletes all rows of these tables. An older database does not have each of them. Inside a transaction, or nobody else has the file. */
export function emptyTables(db: Db, ...which: ("door" | "twice")[]) {
  const there = tablesOf(db);
  for (const [table, what] of Object.entries(IN_COPY)) if (what !== "keep" && which.includes(what) && there.has(table)) db.exec(`DELETE FROM ${table}`);
}
/** Before there is one a copy is worth nothing, and would push out a good one. */
export const hasOwner = (db: Db) => tablesOf(db).has("owner") && db.prepare("SELECT 1 FROM owner").get() !== undefined;

/** In bytes. A copy takes no more. */
const sizeOf = (db: Db) => (db.pragma("page_count", { simple: true }) as number) * (db.pragma("page_size", { simple: true }) as number);
/** What has to be free before an update, for the copy and the update itself. Less than the 2 GB of everything else: a start that stops keeps everyone out. */
const neededFor = (file: string) => 2 * [file, `${file}-wal`].reduce((sum, one) => sum + (statSync(one, { throwIfNoEntry: false })?.size ?? 0), 0) + 100 * MB;

/** Throws a CopyError when it cannot be put back. Its version is left to who asks. */
export function checkCopy(copy: Db) {
  let good: boolean;
  try {
    good = copy.pragma("integrity_check", { simple: true }) === "ok" && hasOwner(copy);
  } catch (error) {
    throw new CopyError(problemOf(error), error);
  }
  if (!good) throw new CopyError("broken");
}

/** So that it is still there after a power cut. */
export function toDisk(path: string, flags: string) {
  const file = openSync(path, flags);
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

// The process that writes it is in the name.
const PART = /^\.specula-copy-(\d+)-[\da-f-]{36}(-journal|-wal|-shm)?$/;
const remove = (path: string) => {
  try {
    rmSync(path, { force: true });
  } catch (error) {
    // Windows, while someone has it open. The next look tries again.
    process.emitWarning(error as Error);
  }
};

/** A name for a file that is not good yet. What is left of one goes with tidy. */
export const partIn = (folder: string) => join(folder, `.specula-copy-${process.pid}-${randomUUID()}`);
export const removePart = (part: string) => ["", "-journal", "-wal", "-shm"].forEach((end) => remove(part + end));

/** Writes one copy, or throws a CopyError and leaves everything as it was. The name is there only once the copy is good. version: false and no copy when the database has another one by now. It blocks until it is done. */
export function writeCopy(source: Db, folder: string, name: string, at: number, version?: number): boolean {
  const part = partIn(folder);
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (statSync(folder).mode & 0o077) chmodSync(folder, 0o700);
    closeSync(openSync(part, "wx", 0o600));
    // Counts for the new file too, or it keeps traces of rows that were moved in it.
    source.pragma("secure_delete = ON");
    source.prepare("VACUUM INTO ?").run(part);
    const copy = new Database(part, { fileMustExist: true });
    try {
      if (version !== undefined && copy.pragma("user_version", { simple: true }) !== version) return false;
      // No second file, it would hold what is deleted here.
      copy.pragma("journal_mode = MEMORY");
      copy.pragma("foreign_keys = ON");
      copy.pragma("secure_delete = ON");
      emptyTables(copy, "door", "twice");
      checkCopy(copy);
    } finally {
      copy.close();
    }
    toDisk(part, "r+");
    utimesSync(part, at / 1000, at / 1000);
    renameSync(part, join(folder, name));
    // Windows opens no folder.
    if (process.platform !== "win32") toDisk(folder, "r");
    return true;
  } catch (error) {
    throw error instanceof CopyError ? error : new CopyError(problemOf(error), error);
  } finally {
    removePart(part);
  }
}

function isRunning(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
/** Another program can have the number of a killed one by now, and no copy is without a write for an hour. */
function isOld(path: string) {
  const made = lstatSync(path, { throwIfNoEntry: false });
  return made !== undefined && Math.abs(Date.now() - made.mtimeMs) > HOUR;
}
/** Deletes what a killed process left. Call it only while this one writes none: in Docker the last one had the same number. */
export function tidy(folder: string) {
  for (const name of readdirSync(folder)) {
    const pid = Number(PART.exec(name)?.[1]);
    if (pid && (pid === process.pid || !isRunning(pid) || isOld(join(folder, name)))) remove(join(folder, name));
  }
}

const IN_WORDS: Record<Exclude<CopyProblem, "unknown" | "full">, string> = {
  folder: "it may not write there: give it the right to write into that folder",
  broken: "the database is damaged: put a good copy in its place",
};
/** Before an update of the database: no copy, no update. Throws a StartError. */
export function copyBeforeUpdate(db: Db, version: number, look?: Parameters<typeof canFree>[2]) {
  if (!hasOwner(db)) return;
  const dataDir = dirname(db.name);
  const folder = join(dataDir, COPY_FOLDER);
  const needed = neededFor(db.name);
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    tidy(folder);
    if (!canFree(dataDir, needed, look)) throw new CopyError("full");
    // The clock can be years behind at a start. Dated so, this one would go at once.
    withRoom(dataDir, () => writeCopy(db, folder, BEFORE_UPDATE, Math.max(Date.now(), lastGood(folder)), version));
  } catch (error) {
    const problem = error instanceof CopyError ? error.problem : problemOf(error);
    const words = problem === "unknown" ? `the error was "${(error as Error).message}": see what it is about` : problem === "full" ? `the disk has too little room, ${Math.ceil(needed / MB)} MB have to be free: make room` : IN_WORDS[problem];
    throw new StartError(`Specula could not copy its database into ${folder} before the update, so nothing was changed, and ${words}, then start Specula again.`, { cause: error });
  }
}

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const nameOf = (day: string) => `specula-${day}.db`;
const isDay = (day: string) => !Number.isNaN(Date.parse(day)) && dayOf(Date.parse(day)) === day;
/** The days there is a copy of, the oldest first. */
const daysIn = (folder: string) =>
  readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) => (entry.isFile() ? (/^specula-(\d{4}-\d\d-\d\d)\.db$/.exec(entry.name)?.[1] ?? []) : []))
    .filter(isDay)
    .sort();

/** When the newest one was made, 0 while nobody can look. None after now counts. */
function lastGood(folder: string, now = Infinity) {
  try {
    return Math.max(0, ...daysIn(folder).map((day) => statSync(join(folder, nameOf(day))).mtimeMs).filter((at) => at <= now));
  } catch {
    return 0;
  }
}

/** Only once the one of today is good. */
function dropOld(folder: string, now: number) {
  const days = daysIn(folder);
  // One of a later day is from a clock that was wrong. Only as many as are too many go, since the clock can be wrong now.
  // None while today is the oldest: then the clock is behind, and the later ones are right.
  while (days.length > MOST && days[0] !== dayOf(now)) remove(join(folder, nameOf((days.at(-1)! > dayOf(now) ? days.pop() : days.shift())!)));
  const update = join(folder, BEFORE_UPDATE);
  const made = lstatSync(update, { throwIfNoEntry: false });
  if (!made?.isFile()) return;
  // The clock can be wrong now, so the copy of an earlier day has to agree.
  const earlier = days.filter((day) => day < dayOf(now)).map((day) => Date.parse(day));
  // From a clock that was ahead: its 30 days begin now. With a later day there it can be behind now.
  if (made.mtimeMs > now && earlier.length && days.at(-1) === dayOf(now)) utimesSync(update, now / 1000, now / 1000);
  // 28: the one of yesterday always agrees.
  if (now - made.mtimeMs > 30 * DAY && earlier.some((at) => at - made.mtimeMs > 28 * DAY)) remove(update);
}

export type CopyJob = { file: string; folder: string; name: string; at: number };
/** Starts a copy and returns its end and the way to stop it. */
type Writer = (job: CopyJob) => { done: Promise<void>; stop(): Promise<unknown> };
/** In a thread of its own, since a large database takes seconds on a small machine, and nobody would get an answer meanwhile. */
const inThread: Writer = (job) => {
  // Without the flags of this process: some of them fit no thread.
  const worker = new Worker(new URL("./ownCopyWorker.ts", import.meta.url), { workerData: job, execArgv: [] });
  const done = new Promise<void>((resolve, reject) => {
    worker.once("message", (failed: { problem: CopyProblem; message: string } | null) => (failed ? reject(new CopyError(failed.problem, new Error(failed.message))) : resolve()));
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("The copy ended early.")));
  });
  return { done, stop: () => worker.terminate() };
};

export type OwnCopies = {
  /** Why the last try failed, null once one worked. */
  problem(): CopyProblem | null;
  /** Makes the copy of today when there is none yet. Asked meanwhile, it is the same one. */
  look(): Promise<void>;
  begin(): void;
  /** Ends one that is under way, and no other begins. */
  close(): Promise<void>;
};

/** One copy a day. It looks again and again: a timer for a whole day is wrong after the machine slept, and the copy of a day when Specula was off comes at the start. */
export function createOwnCopies({ db, config, clock, sessions, live, log, disk }: { db: Db; config: Config; clock: Clock; sessions: Sessions; live: Pick<Live, "send">; log: ActivityLog; disk: Pick<Disk, "looked" | "fits"> }, { every = 15 * MINUTE, write = inThread }: { every?: number; write?: Writer } = {}): OwnCopies {
  const folder = join(config.dataDir, COPY_FOLDER);
  let problem: CopyProblem | null = null;
  /** What the open pages heard last, undefined when that is not sure. */
  let told: CopyProblem | null | undefined = null;
  /** One worked since the last entry in the log. */
  let worked = false;
  let timer: NodeJS.Timeout | undefined;
  let looking: Promise<void> | undefined;
  let job: ReturnType<Writer> | undefined;
  let closed = false;

  /** The first failure since the last good copy, also when Specula started again in between. */
  function note() {
    const last = db.prepare<[], number | null>("SELECT max(at) FROM activity WHERE kind = 'ownCopyFailed'").pluck().get() ?? null;
    if (worked || last === null || last <= lastGood(folder, clock())) sessions.change(() => log.add("server", { kind: "ownCopyFailed" }));
    worked = false;
  }
  function send() {
    if (problem === told) return;
    told = undefined;
    live.send({ type: "ownCopy", problem });
    told = problem;
  }
  function tell(now: CopyProblem | null) {
    problem = now;
    if (!now) worked = true;
    for (const step of now ? [send, note] : [send]) {
      try {
        step();
      } catch (error) {
        // A full disk or a damaged database fails here too. The next look tries again.
        process.emitWarning(error as Error);
      }
    }
  }

  async function make() {
    const now = clock();
    const name = nameOf(dayOf(now));
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    tidy(folder);
    // What a killed restore-own left.
    tidy(config.dataDir);
    const made = lstatSync(join(folder, name), { throwIfNoEntry: false });
    // One from later today was made while the clock was wrong.
    if (!made?.isFile() || made.mtimeMs > now + MINUTE) {
      // At the start nobody has looked at the disk yet.
      await disk.looked();
      if (closed) return;
      if (!disk.fits(sizeOf(db)).fits) throw new CopyError("full", new Error("the disk has too little room, 2 GB have to stay free"));
      job = write({ file: db.name, folder, name, at: now });
      await job.done;
    }
    if (!closed) dropOld(folder, now);
  }
  async function look() {
    let now: CopyProblem | null = null;
    try {
      if (closed || !hasOwner(db)) return;
      await make();
    } catch (error) {
      if (closed) return;
      now = error instanceof CopyError ? error.problem : problemOf(error);
      if (now !== problem) process.emitWarning(`Specula could not copy its own database: ${(error as Error).message}`);
    } finally {
      job = undefined;
    }
    if (!closed) tell(now);
  }

  return {
    problem: () => problem,
    look: () => (looking ??= look().finally(() => (looking = undefined))),
    begin() {
      timer = setInterval(this.look, every).unref();
      void this.look();
    },
    async close() {
      closed = true;
      clearInterval(timer);
      if (!job) return;
      await job.stop();
      await looking;
      tidy(folder);
    },
  };
}

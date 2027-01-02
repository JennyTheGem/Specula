import { constants, lstatSync, readdirSync, unlinkSync } from "node:fs";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isServerId } from "../../shared/newServer.ts";
import type { Account } from "../../shared/contract.ts";
import type { Backup } from "../../shared/server.ts";
import { packServer } from "./backupFile.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { serverFiles } from "./serverFiles.ts";
import { serverNow } from "./servers.ts";

/** data/backups/<server>/<number>.tar.gz, and .part while it is written. Anything else in there is not ours. */
const FILE = /^([1-9]\d{0,14})\.(tar\.gz|part)$/;
/** A file with a higher number that someone put there is not taken in: the next ones would run out of digits. */
const HIGHEST_FOUND = 999_999_999;
/** 0, which no backup has, for anything that is no number of one. */
const numberOf = (id: string) => (/^[1-9]\d{0,14}$/.test(id) ? Number(id) : 0);

/** In ms. idle: a download that nobody reads ends. look: how often it is asked again whether it may go on. longest: then it ends in any case. */
export const TIMES = { idle: 60_000, look: 2000, longest: 24 * 60 * 60_000 };

/** most: how many bytes the files may have together, as they were counted before. check: runs once all of it is on the disk and before it counts. When it throws the backup is thrown away, else it says whether the backup is in doubt. */
export type NewBackup = { automatic: boolean; ran: Backup["ran"]; most?: number; signal?: AbortSignal; check?: (made: { bytes: number; leftOut: number }) => Promise<boolean> };

/** So that a new name is still there after a power cut. Windows cannot do that. */
async function syncFolder(folder: string) {
  if (process.platform === "win32") return;
  const handle = await open(folder, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export type Backups = ReturnType<typeof createBackups>;

/** The backups of all servers. No container gets their folder, so only Specula and whoever has the machine writes in there. */
export function createBackups({ config, db, clock, sessions, live, log }: Pick<Parts, "config" | "db" | "clock" | "sessions" | "live" | "log">, { say = console.error, times = TIMES }: { say?: (line: string) => void; times?: typeof TIMES } = {}) {
  const isThere = db.prepare<[string]>("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL");

  function folderOf(server: string) {
    if (!isServerId(server)) throw new TypeError("Not an id of a server.");
    return join(resolve(config.dataDir), "backups", server);
  }
  /** Everything with a name of ours, none when a link has the place of the whole folder. */
  function namesOf(server: string) {
    const folder = folderOf(server);
    if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return [];
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const [name, digits, kind] = FILE.exec(entry.name) ?? [];
      return name ? [{ path: join(folder, name), number: Number(digits), isPart: kind === "part", isFile: entry.isFile() }] : [];
    });
  }
  /** Only the plain files. A link or a folder is left alone. */
  const filesOf = (server: string) => namesOf(server).filter(({ isFile }) => isFile);
  /** When it was made, undefined when this server has none with this id. */
  const madeAt = (server: string, id: string) => db.prepare<[string, number], number>("SELECT at FROM backups WHERE server = ? AND number = ?").pluck().get(server, numberOf(id));

  /** What changes the backups of a server runs alone, a second one is refused. */
  const busy = new Set<string>();
  /** Deletes that run, by server and id. Who wants the same one gone waits for it. */
  const leaving = new Map<string, Promise<void>>();
  async function alone<T>(server: string, work: () => Promise<T>): Promise<T> {
    if (busy.has(server)) throw new Refusal("busy");
    busy.add(server);
    try {
      return await work();
    } finally {
      busy.delete(server);
    }
  }
  /** Never one that was there before, also when the newest is gone or someone put a file or anything else there. */
  function nextNumber(server: string) {
    const highest = Math.max(0, ...namesOf(server).map(({ number }) => number).filter((number) => number <= HIGHEST_FOUND));
    const number = db.prepare<[number, string], number>("UPDATE servers SET lastBackup = max(lastBackup, ?) + 1 WHERE id = ? AND removedAt IS NULL RETURNING lastBackup").pluck().get(highest, server);
    if (number === undefined) throw new Error("This server is not there any more.");
    return number;
  }
  /** Inside a change. */
  const tell = (server: string) => {
    if (isThere.get(server)) live.send({ type: "server", server: serverNow({ db, config, clock }, server) });
  };

  /** Half a backup goes, a file without a row gets one, and a row without its file goes. */
  function tidy(server: string) {
    const files = filesOf(server);
    for (const { path } of files.filter(({ isPart }) => isPart)) unlinkSync(path);
    const whole = files.filter(({ isPart }) => !isPart);
    const rows = new Set(db.prepare<[string], number>("SELECT number FROM backups WHERE server = ?").pluck().all(server));
    const lost = [...rows].filter((number) => !whole.some((file) => file.number === number));
    const found = whole.filter(({ number }) => !rows.has(number) && number <= HIGHEST_FOUND);
    if (!lost.length && !found.length) return;
    sessions.change(() => {
      for (const number of lost) db.prepare("DELETE FROM backups WHERE server = ? AND number = ?").run(server, number);
      for (const { path, number } of found) {
        const { size, mtimeMs } = lstatSync(path);
        db.prepare("INSERT INTO backups (server, number, at, bytes, found) VALUES (?, ?, ?, ?, 1)").run(server, number, Math.max(0, Math.trunc(mtimeMs)), size);
        db.prepare("UPDATE servers SET lastBackup = max(lastBackup, ?) WHERE id = ?").run(number, server);
      }
      tell(server);
    });
  }

  const fileOf = (server: string, id: string) => filesOf(server).find(({ number, isPart }) => number === numberOf(id) && !isPart);

  return {
    times,
    madeAt,
    hasFile: (server: string, id: string) => fileOf(server, id) !== undefined,

    /** For reading, null when there is none. Who gets it closes the handle. */
    async open(server: string, id: string) {
      const file = madeAt(server, id) === undefined ? undefined : fileOf(server, id);
      if (!file) return null;
      // Windows has no flag against links.
      const handle = await open(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        return { handle, size: (await handle.stat()).size };
      } catch (error) {
        await handle.close();
        throw error;
      }
    },

    /** At each start, before anything writes a backup, and for a server that was just added: the list becomes what lies in the folders. */
    begin(added?: string) {
      for (const server of added ? [added] : db.prepare<[], string>("SELECT id FROM servers").pluck().all()) {
        try {
          tidy(server);
        } catch (error) {
          say(`Look at the backups of the server ${server}: ${String(error)}`);
        }
      }
    },

    /** ONLY while Docker says that this server does not run: packs its folder and gives the number of the new backup. When it throws, or its signal says stop, nothing of it is left. */
    write: (server: string, { automatic, ran, most, signal, check = async () => false }: NewBackup) =>
      alone(server, async () => {
        const folder = folderOf(server);
        const number = nextNumber(server);
        await mkdir(folder, { recursive: true, mode: 0o700 });
        if (!lstatSync(folder).isDirectory()) throw new Error("Something else has the place of the folder for backups.");
        const whole = join(folder, `${number}.tar.gz`);
        let path = join(folder, `${number}.part`);
        const handle = await open(path, "wx", 0o600);
        try {
          let made: { bytes: number; leftOut: number };
          try {
            const leftOut = await packServer(serverFiles(config.dataDir, server), handle, { most, signal });
            await handle.sync();
            made = { bytes: (await handle.stat()).size, leftOut };
          } finally {
            await handle.close();
          }
          const inDoubt = await check(made);
          signal?.throwIfAborted();
          if (lstatSync(whole, { throwIfNoEntry: false })) throw new Error("Someone put a file where the new backup belongs.");
          await rename(path, whole);
          path = whole;
          await syncFolder(folder);
          signal?.throwIfAborted();
          sessions.change(() => {
            db.prepare("INSERT INTO backups (server, number, at, bytes, automatic, type, version, inDoubt, leftOut) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(server, number, clock(), made.bytes, Number(automatic), ran?.type ?? null, ran?.version ?? null, Number(inDoubt), made.leftOut);
            tell(server);
          });
          return number;
        } catch (error) {
          await unlink(path).catch(() => {});
          throw error;
        }
      }),

    /** The file first, then its row. ask says who wants it and throws when they may not, it is called inside the change. One that is gone already is no mistake. */
    async remove(server: string, id: string, ask: (how?: { confirmed: true }) => Account) {
      const wanted = sessions.change(() => {
        ask();
        const at = madeAt(server, id);
        // The password last, so that nobody types it for nothing.
        return at === undefined ? null : { at, by: ask({ confirmed: true }) };
      });
      if (!wanted) return;
      const key = `${server}/${id}`;
      const running = leaving.get(key);
      if (running) return running;
      const work = alone(server, async () => {
        const file = fileOf(server, id);
        if (file) await unlink(file.path);
        sessions.change(() => {
          db.prepare("DELETE FROM backups WHERE server = ? AND number = ?").run(server, numberOf(id));
          tell(server);
          log.add(wanted.by, { kind: "backupDeleted", of: wanted.at }, server);
        });
      });
      leaving.set(key, work);
      try {
        await work;
      } finally {
        leaving.delete(key);
      }
    },
  };
}

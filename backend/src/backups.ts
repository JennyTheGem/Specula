import { lstatSync, readdirSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { isServerId } from "../../shared/newServer.ts";
import type { Parts } from "./parts.ts";
import { serverNow } from "./servers.ts";

/** data/backups/<server>/<number>.tar.gz, and .part while it is written. Anything else in there is not ours. */
const FILE = /^([1-9]\d{0,14})\.(tar\.gz|part)$/;
/** A file with a higher number that someone put there is not taken in: the next ones would run out of digits. */
const HIGHEST_FOUND = 999_999_999;

export type Backups = ReturnType<typeof createBackups>;

/** The backups of all servers. No container gets their folder, so only Specula and whoever has the machine writes in there. */
export function createBackups({ config, db, clock, sessions, live }: Pick<Parts, "config" | "db" | "clock" | "sessions" | "live">, { say = console.error }: { say?: (line: string) => void } = {}) {
  const isThere = db.prepare<[string]>("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL");

  function folderOf(server: string) {
    if (!isServerId(server)) throw new TypeError("Not an id of a server.");
    return join(resolve(config.dataDir), "backups", server);
  }
  /** Names of ours that are plain files. A link or a folder is left alone, also in place of the whole folder. */
  function filesOf(server: string) {
    const folder = folderOf(server);
    if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return [];
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const [name, digits, kind] = FILE.exec(entry.name) ?? [];
      return name && entry.isFile() ? [{ path: join(folder, name), number: Number(digits), isPart: kind === "part" }] : [];
    });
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

  return {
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
  };
}

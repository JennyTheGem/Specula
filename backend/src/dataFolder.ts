import { accessSync, closeSync, constants, existsSync, mkdirSync, openSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { isInDocker, StartError } from "./config.ts";
import { COPY_FOLDER, problemOf } from "./ownCopies.ts";
import { RESERVE, RESERVE_FILE } from "./reserve.ts";

/** Beside the database, never in each other: a server's container gets only its own part of servers/. */
const FOLDERS = ["servers", "backups", "faces", COPY_FOLDER];
const DATABASE = "specula.db";
const LOCK = "specula.lock";
/** What is there without a database. A new disk has lost+found. */
const ALSO_OURS = /^(lost\+found|specula\.(lock|db)(-.*)?|specula-kept-.*|\.specula-.*)$/;
/** With the settings of the bot: the backend has fixed addresses, which are taken while it tries to start again and again. */
const IN_DOCKER = "docker compose run --rm --no-deps --user 0 --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER --volume data:/data bot";

/** Makes the folder for all data and sees whether Specula can write there. It never changes an owner, it only says how. Throws a StartError. Tests say who asks and where. */
export function openDataFolder(dataDir: string, { user = process.getuid?.(), inDocker = isInDocker() } = {}) {
  const top = resolve(dataDir);
  let owner = user;
  const ours = (path: string) => {
    owner = statSync(path, { throwIfNoEntry: false })?.uid ?? owner;
    // One that is open to everyone would let it write too. Root may go anywhere.
    return !user || owner === user;
  };
  /** What repairs it. Never for a folder with other things in it: a mistyped path would give a whole home to Specula. */
  const repair = () => {
    if (user === undefined || !existsSync(top)) return "";
    const setting = inDocker ? "DATA_FOLDER in .env" : "DATA_DIR";
    let first = "";
    try {
      const names = readdirSync(top);
      if (!names.includes(DATABASE) && names.some((name) => ![...FOLDERS, RESERVE, RESERVE_FILE].includes(name) && !ALSO_OURS.test(name))) return ` Other files are in it too: see whether ${setting} is the right folder.`;
    } catch {
      first = ` Specula cannot look into it, so first see whether ${setting} is the right folder.`;
    }
    const command = owner === user ? "chmod -R u+rwX" : `chown -R ${user}:${process.getgid?.() ?? user}`;
    // chown -R does not go into a link.
    const real = realpathSync(top);
    const path = /^[\w./-]+$/.test(real) ? real : `'${real.replaceAll("'", "'\\''")}'`;
    return `${first} Repair it with "${inDocker ? IN_DOCKER : "sudo"} ${command} ${path}", then start Specula again.`;
  };
  const refuse = () => new StartError(`Specula cannot write into its data folder ${top}, or it belongs to someone else.${repair()}`);

  try {
    for (const folder of [top, ...FOLDERS.map((name) => join(top, name))]) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      if (!ours(folder)) throw refuse();
      const trial = join(folder, ".specula-trial");
      writeFileSync(trial, "", { mode: 0o600 });
      rmSync(trial, { force: true });
    }
    // A command that ran as root can leave it.
    for (const file of [join(top, DATABASE), join(top, LOCK)]) {
      if (!ours(file)) throw refuse();
      if (existsSync(file)) accessSync(file, constants.R_OK | constants.W_OK);
    }
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === undefined) throw error;
    throw ["EACCES", "EPERM"].includes(code) ? refuse() : new StartError(`Specula cannot write into its data folder ${top} (${code}).`);
  }
}

export const STILL_RUNS = `Specula still runs, or another of its commands does. Nothing was changed. Stop it first${isInDocker() ? ' with "docker compose stop backend"' : ""}, then try again.`;
/** Specula holds its data folder as long as it runs, and restore-own only alone. In a file of its own, since nobody can lock a database that is broken or gone. The system lets go of it when the process ends, whatever ended it. Keep what it gives: without that it is open again. */
export function holdDataFolder(dataDir: string, alone = false, busy = alone ? STILL_RUNS : "An old copy of the database is being put back right now. Start Specula again once that is done.") {
  const file = join(resolve(dataDir), LOCK);
  let lock: Database.Database | undefined;
  try {
    closeSync(openSync(file, "a", 0o600));
    // On Windows two that come at the same moment stand in each other's way.
    lock = new Database(file, { timeout: alone ? 0 : 500 });
    lock.exec(alone ? "BEGIN EXCLUSIVE" : "BEGIN; SELECT count(*) FROM sqlite_master");
    return lock;
  } catch (error) {
    lock?.close();
    const { code } = error as { code?: string };
    if (code === undefined) throw error;
    if (code === "SQLITE_BUSY") throw new StartError(busy);
    throw new StartError(`Specula cannot use ${file} (${code}), so nothing was changed. ${problemOf(error) === "full" ? "Make room on the disk, then try again." : "See whether you may write into that folder. If you may, stop Specula and delete this file: the next start makes a new one."}`);
  }
}
/** For a command that may run beside Specula. Null when nobody held the folder yet: a file that root makes here would keep Specula out. */
export const holdBeside = (dataDir: string) =>
  existsSync(join(resolve(dataDir), LOCK)) ? holdDataFolder(dataDir, false, "An old copy of the database is being put back right now, so nothing was changed. Try again once that is done.") : null;

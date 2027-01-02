import { accessSync, constants, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isInDocker, StartError } from "./config.ts";
import { COPY_FOLDER } from "./ownCopies.ts";

/** Beside the database, never in each other: a server's container gets only its own part of servers/. */
const FOLDERS = ["servers", "backups", "faces", COPY_FOLDER];
const DATABASE = "specula.db";
/** A new disk has it. */
const OF_THE_DISK = "lost+found";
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
      if (!names.includes(DATABASE) && names.some((name) => ![...FOLDERS, OF_THE_DISK].includes(name))) return ` Other files are in it too: see whether ${setting} is the right folder.`;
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
    const database = join(top, DATABASE);
    if (!ours(database)) throw refuse();
    if (existsSync(database)) accessSync(database, constants.R_OK | constants.W_OK);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === undefined) throw error;
    throw ["EACCES", "EPERM"].includes(code) ? refuse() : new StartError(`Specula cannot write into its data folder ${top} (${code}).`);
  }
}

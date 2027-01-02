// For when Specula's own database is broken or has lost something: puts one of its copies back. Only while Specula is stopped.
// Usage: npm run restore-own, which lists the copies, then npm run restore-own <file>
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { plain } from "../../../shared/text.ts";
import { isInDocker, StartError } from "../config.ts";
import { holdDataFolder } from "../dataFolder.ts";
import { BEFORE_UPDATE, COPY_FOLDER, tidy } from "../ownCopies.ts";
import { backIn, copiesIn, problemIn, putBack, readCopy, readLists, unknownIn, type Copy } from "../restoreOwn.ts";
import { createSecretBox, fits, keyFrom } from "../secretBox.ts";
import { run, sure } from "./command.ts";

const [typed, ...more] = process.argv.slice(2);
const inDocker = isInDocker();
const RESTORE = `${inDocker ? "docker compose run --rm backend " : ""}npm run restore-own <file>`;

function list(folder: string) {
  const copies = copiesIn(folder);
  if (!copies.length) return `There are no copies in ${folder}. If you have one somewhere else: ${RESTORE}, with its path.`;
  const width = Math.max(...copies.map(({ name }) => name.length));
  const lines = copies.map(({ name, day, bytes }) => `  ${name.padEnd(width)}  ${day}  ${(bytes / 1e6).toFixed(1)} MB${name === BEFORE_UPDATE ? "  from before the last update" : ""}`);
  return `The copies in ${folder}, newest first:\n${lines.join("\n")}\nTo put one back stop Specula${inDocker ? ' with "docker compose stop backend"' : ""}, then: ${RESTORE}`;
}

/** A name from a file that someone could have changed: codes for the terminal would hide lines. */
const shown = (name: string) => plain(name, 32);
const namesOf = (all: { name: string }[]) => all.map(({ name }) => shown(name)).join(", ");

function opens({ db }: Copy, secretKey: string) {
  try {
    return fits(db, createSecretBox(keyFrom(secretKey, ""))) !== false;
  } catch {
    return false;
  }
}

await run(async ({ dataDir, secretKey }) => {
  const top = resolve(dataDir);
  const copies = join(top, COPY_FOLDER);
  if (typed === undefined) return list(copies);
  if (!existsSync(top)) throw new StartError(`There is no data folder at ${top}. DATA_DIR in .env names it.`);
  const file = join(top, "specula.db");
  // npm runs it in another folder than the one it was typed in.
  const path = /[\\/]/.test(typed) || !existsSync(join(copies, typed)) ? resolve(process.env.INIT_CWD ?? "", typed) : join(copies, typed);
  const hold = holdDataFolder(top, true);
  try {
    tidy(top);
    const copy = readCopy(path, file);
    const now = readLists(file);
    const [unknown, back] = [unknownIn(copy, now), backIn(copy, now)].map(namesOf);
    const admins = copy.db.prepare<[], { name: string; main: number }>("SELECT name, id IN (SELECT account FROM owner) AS main FROM accounts WHERE admin = 1 OR main ORDER BY main DESC, name").all();
    const why = now ? `does not know ${unknown}` : existsSync(file) ? "cannot be read" : "is gone";
    const question = [
      `${copy.name} is from ${copy.day}. Admins of all servers in it:`,
      ...admins.map(({ name, main }) => `  ${shown(name)}${main ? " (main owner)" : ""}`),
      "People who were removed since that day are back, and the old passwords of that day count again. Everything else that changed since then is gone too, such as new accounts and settings.",
      "Two-factor is as it was that day too: whoever turned it on since has to do that again, and recovery codes used since work once more.",
      "No Minecraft server starts by itself afterwards, and one that runs now is stopped.",
      back && `Removed since that day and back again: ${back}. Who may join there comes from the files in data/servers, so look through the whitelist before you start it.`,
      unknown && `The database of today ${why}, so nobody knows who is on the whitelist by now: that of the copy goes into the game. Changes to whitelist, bans and operators since that day may be gone.`,
      !opens(copy, secretKey) && `SECRET_KEY in .env is not the one this copy was locked with, so Specula will not start with it. Put the old .env back, or run "${inDocker ? "docker compose run --rm backend " : ""}npm run forget-secrets" after this, which deletes the stored bot token.`,
      'Type "yes" to go on: ',
    ];
    if (!(await sure(question.filter(Boolean).join("\n")))) throw new StartError('Nothing was changed. It needs a "yes", typed in a terminal.');
    const kept = putBack(copy, now, file, Date.now());
    return [
      `Done. ${copy.name} is the database of Specula again.`,
      "Everyone has to sign in again, and all links to join are dead.",
      "No Minecraft server starts by itself: start each one in Specula.",
      `Now start Specula${inDocker ? ' with "npm run docker"' : ""}.`,
      kept && `The database from before is kept in ${kept}. Delete it once all is well, it holds password hashes too.`,
    ].filter(Boolean).join("\n");
  } catch (error) {
    const problem = error instanceof StartError ? null : problemIn(error);
    throw problem ? new StartError(problem) : error;
  } finally {
    hold.close();
  }
}, more.length || typed?.startsWith("-") ? "Usage: npm run restore-own <file>, with a name from data/own-backups or a path. Without a file it lists the copies." : null);

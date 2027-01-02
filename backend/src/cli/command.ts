// What the commands on the machine share.
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import Database from "better-sqlite3";
import { isUserName } from "../../../shared/access.ts";
import type { Account } from "../../../shared/contract.ts";
import { accountOf } from "../auth/gate.ts";
import { readConfig, StartError, type Config } from "../config.ts";
import { holdBeside } from "../dataFolder.ts";
import { openExisting, type Db } from "../db.ts";

/** Runs work and prints its answer. What can be expected to go wrong is one sentence and exit 1. wrongUse: the sentence when it was typed wrong, then nothing runs. */
export async function run(work: (config: Config) => string | Promise<string>, wrongUse: string | null = null) {
  try {
    if (wrongUse !== null) throw new StartError(wrongUse);
    console.log(await work(readConfig(process.env)));
  } catch (error) {
    process.exitCode = 1;
    if (error instanceof StartError) console.error(error.message);
    else if (error instanceof Database.SqliteError) console.error(`The database cannot be used right now, nothing was changed: ${error.message} (${error.code}).`);
    else throw error;
  }
}

/** The same with the database that is there. */
export const command = (work: (db: Db, config: Config) => string | Promise<string>, wrongUse: string | null = null) =>
  run(async (config) => {
    const hold = holdBeside(config.dataDir);
    let db: Db | undefined;
    try {
      db = openExisting(resolve(config.dataDir, "specula.db"));
      return await work(db, config);
    } finally {
      db?.close();
      hold?.close();
    }
  }, wrongUse);

/** Only a typed yes counts, nobody there is a no. */
export async function sure(question: string) {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  try {
    // Without anyone to answer the question would wait for ever.
    return (await Promise.race([lines.question(question), new Promise<string>((resolve) => lines.once("close", () => resolve("")))])).trim() === "yes";
  } finally {
    lines.close();
  }
}

/** The same for a command with one argument, the name of an account. find looks it up as it is now. */
export async function accountCommand(name: string, work: (db: Db, find: () => Account) => string | Promise<string>) {
  const usage = `Usage: npm run ${name} <name>, with -- before a name that starts with a dash.`;
  const [typed, ...more] = process.argv.slice(2);
  await command((db) => {
    const find = () => {
      const id = db.prepare<[string], string>("SELECT id FROM accounts WHERE name = ?").pluck().get(typed);
      const account = id === undefined ? null : accountOf(db, id);
      if (account) return account;
      // An account can be called --help, so this comes after the look.
      if (typed.startsWith("-")) throw new StartError(usage);
      // Anything else could hold codes for the terminal.
      throw new StartError(isUserName(typed) ? `There is no account with the name ${typed}.` : "There is no account with that name. Names have 3 to 32 letters, digits, dots, dashes and underscores.");
    };
    return work(db, find);
  }, !typed || more.length ? usage : null);
}

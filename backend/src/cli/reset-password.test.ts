import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import Database from "better-sqlite3";
import { expect, test } from "vitest";
import { createPasswords } from "../auth/passwords.ts";
import { createSessions } from "../auth/sessions.ts";
import { openDb } from "../db.ts";
import { folder, lastEntry, runCommand, withAccounts, type Test } from "./testCommand.ts";

const passwordIn = (output: string) => /^The new password of \S+ is ([A-HJ-NP-Z2-9]{20})\n/.exec(output)?.[1] ?? "";
const passwords = createPasswords();

function open(it: Test) {
  const { path, file } = folder(it);
  const db = withAccounts(file);
  it.onTestFinished(() => void db.close());
  const sessions = createSessions(db, Date.now);
  const signIn = (account: string) => sessions.change(({ open, remember }) => [open(account, { address: "192.0.2.1", userAgent: "" }), remember(account, null)]);
  const account = (id: string) => db.prepare<[string], { hash: string; ownPassword: number }>("SELECT hash, ownPassword FROM accounts WHERE id = ?").get(id)!;
  const signedIn = () => ["sessions", "knownBrowsers"].map((table) => db.prepare(`SELECT account FROM ${table} ORDER BY account`).pluck().all());
  return { path, file, db, signIn, account, signedIn, reset: (...args: string[]) => runCommand("reset-password", args, { DATA_DIR: path }) };
}

// Several at the same moment: most of the time is the start of the command.
test.concurrent("gives a random password once, ends every session of that account and says so in the log", async (it) => {
  const { path, db, signIn, account, signedIn, reset } = open(it);
  for (const id of ["m", "m", "o"]) signIn(id);
  const makers = () => db.prepare("SELECT maker FROM joinLinks").pluck().all();
  for (const id of ["m", "m", "o"]) db.prepare("INSERT INTO joinLinks (tokenHash, server, createdAt, id, name, note, maker) VALUES (randomblob(32), 'survival', 0, hex(randomblob(8)), '', 'off', ?)").run(id);
  const { code, output } = await reset("mira.k-1_X");
  const password = passwordIn(output);
  expect([code, output.split(password).length]).toEqual([0, 2]);
  expect(output).toContain("Mira.K-1_x");
  expect(await passwords.check(password, account("m").hash, "known")).toBe(true);
  expect([account("m").ownPassword, passwords.needsRehash(account("m").hash)]).toEqual([0, false]);
  expect(signedIn()).toEqual([["o"], ["o"]]);
  expect(makers()).toEqual(["o"]);
  expect(lastEntry(db)).toEqual({ kind: "accountChanged", account: null, name: "script", details: '{"account":"Mira.K-1_x","parts":["password"]}' });
  expect(db.prepare("SELECT role FROM roles WHERE account = 'm'").pluck().get()).toBe("moderator");

  // Another owner stays one.
  db.exec("UPDATE accounts SET coOwner = 1 WHERE id = 'a'");
  expect(await passwords.check(passwordIn((await reset("adam")).output), account("a").hash, "known")).toBe(true);
  expect(db.prepare("SELECT admin, coOwner, ownPassword FROM accounts WHERE id = 'a'").raw().get()).toEqual([1, 1, 0]);

  // The main owner too, and stays it.
  const again = passwordIn((await reset("olivia")).output);
  expect(await passwords.check(again, account("o").hash, "known")).toBe(true);
  expect(again).not.toBe(password);
  expect(db.prepare("SELECT account FROM owner").pluck().get()).toBe("o");
  expect(signedIn()).toEqual([[], []]);
  for (const file of readdirSync(path)) for (const each of [password, again]) expect(readFileSync(`${path}/${file}`).includes(each), file).toBe(false);
}, 30_000);

test.concurrent("two-factor goes with the password, for that account only, and it says so", async (it) => {
  const { db, reset } = open(it);
  db.exec("INSERT INTO twoFactor VALUES ('o', 0), ('m', 0); INSERT INTO recoveryCodes VALUES ('o', zeroblob(32)); INSERT INTO secrets VALUES ('twoFactor o', x'00'), ('twoFactor m', x'00')");
  expect((await reset("adam")).output).not.toContain("wo-factor");
  const { code, output } = await reset("olivia");
  expect([code, output]).toEqual([0, expect.stringContaining("\nTwo-factor sign in was on and is off now")]);
  expect([db.prepare("SELECT account FROM twoFactor").pluck().all(), db.prepare("SELECT count(*) FROM recoveryCodes").pluck().get(), db.prepare("SELECT purpose FROM secrets").pluck().all()]).toEqual([["m"], 0, ["twoFactor m"]]);
  expect(lastEntry(db)).toEqual({ kind: "twoFactorReset", account: null, name: "script", details: '{"account":"olivia"}' });
}, 30_000);

test.concurrent("wrong uses change nothing and print no codes for the terminal", async (it) => {
  const { file, db, reset } = open(it);
  db.close();
  const before = readFileSync(file);
  for (const args of [[], [""], ["olivia", "my-own-password"], ["--force"]]) expect(await reset(...args), String(args)).toEqual({ code: 1, output: expect.stringMatching(/^Usage: npm run reset-password <name>.*\n$/) });
  expect(await reset("nobody")).toEqual({ code: 1, output: "There is no account with the name nobody.\n" });
  for (const name of ["\u001b[31molivia", "olivia\u0007", "o'; DROP TABLE accounts; --", "\u202eolivia", "%"]) expect(await reset(name), name).toEqual({ code: 1, output: expect.stringMatching(/^There is no account with that name\. [ -~]*\n$/) });
  expect(await reset("__proto__")).toEqual({ code: 1, output: "There is no account with the name __proto__.\n" });
  expect(readFileSync(file).equals(before)).toBe(true);
  // An account can have such a name.
  expect(passwordIn((await reset("--help")).output)).not.toBe("");
}, 60_000);

test.concurrent("without a database of this version it creates and changes nothing", async (it) => {
  const { path, file } = folder(it);
  const reset = () => runCommand("reset-password", ["olivia"], { DATA_DIR: path });
  expect(await reset()).toEqual({ code: 1, output: expect.stringMatching(/^There is no database at [^\n]+DATA_DIR[^\n]+\n$/) });
  for (const args of [[], ["olivia", "adam"]]) expect(await runCommand("reset-password", args, { DATA_DIR: path }), String(args)).toEqual({ code: 1, output: expect.stringMatching(/^Usage: /) });
  expect(readdirSync(path)).toEqual([]);
  expect(await runCommand("reset-password", ["olivia"], { DATA_DIR: `${path}/more` })).toMatchObject({ code: 1 });
  expect(existsSync(`${path}/more`)).toBe(false);
  const filled = withAccounts(file);
  const now = filled.pragma("user_version", { simple: true }) as number;
  filled.close();
  for (const version of [now - 1, now + 1]) {
    const db = new Database(file);
    db.pragma(`user_version = ${version}`);
    db.close();
    const before = readFileSync(file);
    expect(await reset()).toEqual({ code: 1, output: expect.stringMatching(/^The database was made by another version[^\n]+\n$/) });
    expect(readFileSync(file).equals(before)).toBe(true);
  }
  writeFileSync(file, "no database, but long enough to look like one".repeat(30));
  expect(await reset()).toEqual({ code: 1, output: expect.stringMatching(/^The database cannot be used right now[^\n]+\n$/) });
}, 30_000);

// Alone, so that its fixed wait is long enough.
test("an account that goes while the password is hashed gets none", async (it) => {
  const { file, signIn, reset } = open(it);
  signIn("o");
  const other = openDb(file);
  it.onTestFinished(() => void other.close());
  // The command reads, hashes, and then waits for this.
  other.exec("BEGIN IMMEDIATE; DELETE FROM accounts WHERE id = 'm'");
  const running = reset("mira.k-1_x");
  await wait(2500);
  other.exec("COMMIT");
  expect(await running).toEqual({ code: 1, output: "There is no account with the name mira.k-1_x.\n" });
  expect(lastEntry(other)).toBeUndefined();
}, 30_000);

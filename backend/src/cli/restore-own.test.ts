import { spawn, spawnSync } from "node:child_process";
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, truncateSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { expect, test } from "vitest";
import { createPasswords } from "../auth/passwords.ts";
import { migrations, openDb } from "../db.ts";
import { BEFORE_UPDATE, COPY_FOLDER, writeCopy } from "../ownCopies.ts";
import { RESERVE, RESERVE_FILE } from "../reserve.ts";
import { createSecretBox, keyFrom, lockWith } from "../secretBox.ts";
import { PASSWORD } from "../testAccounts.ts";
import { SECRET_KEY } from "../testParts.ts";
import { folder, lastEntry, runCommand, specula, withAccounts, type Test } from "./testCommand.ts";

const NAME = "specula-2027-01-02.db";

/** Accounts, a server that should run, and a copy of that day. Since then adam is gone. */
async function open(it: Test) {
  const { path, file } = folder(it);
  const db = withAccounts(file);
  db.prepare("UPDATE accounts SET hash = ? WHERE id = 'o'").run(await createPasswords().hash(PASSWORD, "known"));
  db.exec("UPDATE servers SET shouldRun = 1");
  lockWith(db, createSecretBox(keyFrom(SECRET_KEY, "")));
  const copies = join(path, COPY_FOLDER);
  writeCopy(db, copies, NAME, Date.UTC(2027, 0, 2));
  const copy = (name: string) => copyFileSync(join(copies, NAME), join(copies, name));
  db.exec("DELETE FROM accounts WHERE id = 'a'");
  db.close();
  /** Every file there is, by its bytes, without the reserve a running Specula may make at any time. but: one that Windows does not let read while Specula runs. */
  const all = (but = "") => readdirSync(path, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && !["specula.lock", RESERVE, RESERVE_FILE, but].includes(one.name)).map((one) => join(one.parentPath, one.name)).sort().map((each) => [each, readFileSync(each).toString("latin1")]);
  const names = (from = file) => {
    const now = new Database(from, { readonly: true });
    const found = now.prepare("SELECT id FROM accounts ORDER BY id").pluck().all().join("");
    now.close();
    return found;
  };
  const run = (args: string[], typed: Parameters<typeof runCommand>[2]["typed"] = "yes", key = SECRET_KEY) => runCommand("restore-own", args, { DATA_DIR: path, INIT_CWD: path, typed, ["SECRET_KEY"]: key });
  return { path, file, copies, copy, all, names, run, kept: () => readdirSync(path).filter((name) => name.startsWith("specula-kept-")) };
}
const spoken = (code: number, output: string | RegExp) => ({ code, output: typeof output === "string" ? output : expect.stringMatching(output) });

// Several at the same moment: most of the time is the start of the command.
test.concurrent("without a file it lists the copies, the newest first, and changes nothing", async (it) => {
  const { path, copies, copy, all, run } = await open(it);
  copy("specula-2026-12-30.db");
  copy(BEFORE_UPDATE);
  utimesSync(join(copies, BEFORE_UPDATE), Date.UTC(2027, 0, 1) / 1000, Date.UTC(2027, 0, 1) / 1000);
  writeFileSync(join(copies, ".specula-copy-1-x"), "");
  const before = all();
  const { code, output } = await run([]);
  expect([code, output.replace(/\d\.\d MB/g, "small").split("\n").map((line) => line.trim().split(/ {2,}/))]).toEqual([0, [
    [`The copies in ${copies}, newest first:`],
    [NAME, "2027-01-02", "small"],
    [BEFORE_UPDATE, "2027-01-01", "small", "from before the last update"],
    ["specula-2026-12-30.db", "2026-12-30", "small"],
    ["To put one back stop Specula, then: npm run restore-own <file>"],
    [""],
  ]]);
  expect(all()).toEqual(before);
  expect(await runCommand("restore-own", [], { DATA_DIR: join(path, "nowhere") })).toEqual(spoken(0, /^There are no copies in /));
  for (const args of [["a", "b"], ["--help"]]) expect(await run(args)).toEqual(spoken(1, /^Usage: npm run restore-own <file>, [^\n]+\n$/));
}, 30_000);

test.concurrent("it shows the admins and asks, and only a typed yes changes anything", async (it) => {
  const { all, run } = await open(it);
  const before = all();
  for (const typed of ["no", "y", "", null]) {
    const { code, output } = await run([NAME], typed);
    expect([typed, code]).toEqual([typed, 1]);
    expect(output).toMatch(/^specula-2027-01-02\.db is from 2027-01-02\. Admins of all servers in it:\n {2}olivia \(main owner\)\n {2}adam\nPeople who were removed since that day are back, and the old passwords/);
    expect(output).toContain("\nTwo-factor is as it was that day too: whoever turned it on since has to do that again, and recovery codes used since work once more.\n");
    expect(output).toMatch(/Nothing was changed\. It needs a "yes", typed in a terminal\.\n$/);
    for (const other of ["SECRET_KEY", "whitelist"]) expect(output).not.toContain(other);
    expect(all()).toEqual(before);
  }
}, 30_000);

test.concurrent("with a yes the copy is back, twice in a row too, the one of today is kept, and the copy stays as it is", async (it) => {
  const { path, file, copies, names, run, kept } = await open(it);
  const copy = readFileSync(join(copies, NAME));
  const { code, output } = await run([NAME]);
  expect([code, kept()]).toEqual([0, [expect.stringMatching(/^specula-kept-\d{4}-\d\d-\d\d-\d{6}\.db$/)]]);
  expect(output).toContain(`The database from before is kept in ${join(path, kept()[0])}.`);
  expect([names(), names(join(path, kept()[0]))]).toEqual(["ahmo", "hmo"]);
  const db = openDb(file);
  expect([lastEntry(db), db.prepare("SELECT shouldRun, nextTryAt FROM servers").raw().all()]).toEqual([{ kind: "ownCopyPutBack", account: null, name: "script", details: "{}" }, [[0, null]]]);
  db.close();
  // With a path, as npm gives the folder it was typed in.
  expect((await run([join(COPY_FOLDER, NAME)])).code).toBe(0);
  expect([names(), kept().length, readFileSync(join(copies, NAME)).equals(copy)]).toEqual(["ahmo", 2, true]);
}, 30_000);

test.concurrent("what cannot be put back gets one sentence and changes nothing", async (it) => {
  const { path, copies, copy, all, run } = await open(it);
  const [cut, none, newer, ownerless, aside, empty] = ["cut.db", "none.db", "newer.db", "ownerless.db", "aside.db", "empty.db"].map((name) => join(copies, name));
  for (const name of ["cut.db", "newer.db", "ownerless.db", "aside.db"]) copy(name);
  truncateSync(cut, 100_000);
  writeFileSync(none, "hello ".repeat(2000));
  writeFileSync(empty, "");
  writeFileSync(`${aside}-wal`, "more");
  for (const [each, sql] of [[newer, `PRAGMA user_version = ${migrations.length + 1}`], [ownerless, "DELETE FROM owner"]]) {
    const db = new Database(each);
    db.exec(sql);
    db.close();
  }
  mkdirSync(join(copies, "folder.db"));
  const before = all();
  for (const [name, why] of [
    ["cut.db", "cut\\.db is damaged\\. Take another copy\\."],
    ["none.db", "none\\.db is no database\\."],
    ["empty.db", "empty\\.db is no database\\."],
    ["newer.db", "newer\\.db was made by a newer version of Specula\\. Update Specula, then try again\\."],
    ["ownerless.db", "ownerless\\.db has no main owner, [^\\n]+"],
    ["aside.db", "aside\\.db is no whole copy: [^\\n]+"],
    ["folder.db", "[^\\n]+folder\\.db is no file\\."],
    ["missing.db", "There is no file [^\\n]+missing\\.db\\."],
    [join(path, "specula.db"), "[^\\n]+ is the database that Specula uses now\\."],
  ]) {
    expect([name, await run([name])]).toEqual([name, spoken(1, new RegExp(`^${why} Nothing was changed\\.\\n$`))]);
    expect(all()).toEqual(before);
  }
}, 60_000);

test.concurrent("with another SECRET_KEY it says so before the question, and when nobody knows the whitelist too", async (it) => {
  const { file, run, names } = await open(it);
  for (const key of ["", Buffer.alloc(32, "other").toString("base64")]) expect((await run([NAME], "no", key)).output).toMatch(/SECRET_KEY in \.env is not the one this copy was locked with.*"npm run forget-secrets".*\nType "yes"/);
  writeFileSync(file, "broken ".repeat(2000));
  const { code, output } = await run([NAME]);
  expect(output).toContain("The database of today cannot be read, so nobody knows who is on the whitelist by now: that of the copy goes into the game. Changes to whitelist, bans and operators since that day may be gone.\n");
  expect([code, names()]).toEqual([0, "ahmo"]);
}, 30_000);

test.concurrent("while Specula runs it changes nothing, also when the running one is an older Specula", async (it) => {
  const { path, file, run, names, kept } = await open(it);
  const { runs, end } = await specula(it, path);
  const refused = spoken(1, /^Specula still runs, [^\n]+ Nothing was changed\. Stop it first, then try again\.\n$/);
  expect(await run([NAME])).toEqual(refused);
  expect([runs(), names(), kept()]).toEqual([true, "hmo", []]);
  await end();

  // One without the lock on the folder, in a process of its own.
  const code = `const db = new (require("better-sqlite3"))(${JSON.stringify(file)}); db.pragma("journal_mode = WAL"); db.exec("UPDATE accounts SET createdAt = 7"); console.log("open"); setInterval(() => {}, 1000)`;
  const older = spawn(process.execPath, ["-e", code], { cwd: import.meta.dirname });
  const closed = new Promise((resolve) => older.once("close", resolve));
  await new Promise((resolve) => older.stdout.once("data", resolve));
  const { code: exit, output } = await run([NAME]);
  older.kill();
  await closed;
  expect([exit, output]).toEqual([1, expect.stringMatching(/Specula still runs, [^\n]+\n$/)]);
  expect([names(), kept(), existsSync(file)]).toEqual(["hmo", [], true]);
  expect((await run([NAME])).code).toBe(0);
}, 60_000);

test.concurrent("while Specula runs on a broken database it changes nothing either", async (it) => {
  const { path, file, copy, all, run } = await open(it);
  // Without a copy of today it makes one after it listens, while the files are compared.
  const today = `specula-${new Date().toISOString().slice(0, 10)}.db`;
  if (today !== NAME) copy(today);
  const { runs } = await specula(it, path);
  // The start still writes for a moment after it listens.
  let seen = "";
  await it.expect.poll(() => seen === (seen = JSON.stringify(all("specula.db-shm"))), { interval: 500, timeout: 15_000 }).toBe(true);
  const handle = openSync(file, "r+");
  writeSync(handle, Buffer.alloc(4096, 7), 0, 4096, 0);
  closeSync(handle);
  const before = all("specula.db-shm");
  expect(await run([NAME])).toEqual(spoken(1, /^Specula still runs, /));
  expect([runs(), all("specula.db-shm")]).toEqual([true, before]);
}, 60_000);

test.concurrent("the real Specula starts with it: the password of that day counts, the old cookie opens nothing, and no server starts", async (it) => {
  const { path, file, copies, run } = await open(it);
  const first = await specula(it, path);
  const cookie = await first.signIn();
  expect(await first.status(cookie)).toBe(200);
  const db = new Database(file);
  // One with everything in it, as from elsewhere, shows that the cookie is right.
  db.prepare("VACUUM INTO ?").run(join(path, "whole.db"));
  db.close();
  await first.end();
  copyFileSync(join(path, "whole.db"), join(copies, "whole.db"));
  expect((await run(["whole.db"])).code).toBe(0);
  const second = await specula(it, path);
  expect([await second.status(cookie), await second.status(await second.signIn())]).toEqual([401, 200]);
  await second.end();
  // And with a plain copy of it the same cookie does open.
  for (const end of ["-wal", "-shm"]) rmSync(`${file}${end}`, { force: true });
  copyFileSync(join(path, "whole.db"), file);
  const third = await specula(it, path);
  expect(await third.status(cookie)).toBe(200);
}, 90_000);

test.concurrent("a Specula that starts while it asks says why it cannot", async (it) => {
  const { path, run } = await open(it);
  let other: unknown;
  const { code } = await run([NAME], () => {
    const { status, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("../main.ts", import.meta.url))], { env: { ...process.env, PORT: "0", BOT_PORT: "0", DATA_DIR: path, SECRET_KEY }, encoding: "utf8", timeout: 20_000 });
    other = [status, stderr];
    return "yes";
  });
  expect([code, other]).toEqual([0, [1, "An old copy of the database is being put back right now. Start Specula again once that is done.\n"]]);
}, 60_000);

test.concurrent("no other command changes the database while it asks: what it did would be thrown away", async (it) => {
  const { path, run } = await open(it);
  const reset = () => spawnSync(process.execPath, [fileURLToPath(new URL("reset-password.ts", import.meta.url)), "olivia"], { env: { ...process.env, DATA_DIR: path, SECRET_KEY }, encoding: "utf8", timeout: 20_000 });
  let other: unknown;
  const { code } = await run([NAME], () => {
    const { status, stdout, stderr } = reset();
    other = [status, stdout, stderr];
    return "yes";
  });
  expect([code, other]).toEqual([0, [1, "", "An old copy of the database is being put back right now, so nothing was changed. Try again once that is done.\n"]]);
  expect(reset().status).toBe(0);
  // And beside a running Specula it still works.
  await specula(it, path);
  expect(reset().status).toBe(0);
}, 60_000);

test.concurrent("names out of the copy are shown without codes for the terminal, and a server that was removed since is named", async (it) => {
  const { file, copies, run } = await open(it);
  const copy = new Database(join(copies, NAME));
  copy.prepare("INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('new', ?, 'Vanilla', '1.21.11', 4, 0)").run("x\x1b[6A\x1b[2K y\nz");
  copy.close();
  const db = openDb(file);
  db.exec("UPDATE servers SET removedAt = 9");
  db.close();
  const { output } = await run([NAME], "no");
  // eslint-disable-next-line no-control-regex
  expect(output).not.toMatch(/\x1b/);
  expect(output).toContain("\nRemoved since that day and back again: Survival. Who may join there comes from the files in data/servers, so look through the whitelist before you start it.\nThe database of today does not know x [6A [2K y z, so nobody knows");
}, 30_000);

test.concurrent("a folder or a lock that it cannot use is one sentence, for the start of Specula too", async (it) => {
  const { path, copies, run, all } = await open(it);
  const lock = join(path, "specula.lock");
  writeFileSync(lock, "");
  chmodSync(lock, 0o444);
  const before = all();
  // Root may write everywhere.
  if (process.getuid?.() !== 0) {
    expect(await run([NAME])).toEqual(spoken(1, /^Specula cannot use [^\n]+specula\.lock \(E\w+\), so nothing was changed\. [^\n]+\n$/));
    await expect(specula(it, path)).rejects.toThrow(/^Specula cannot write into its data folder [^\n]+\n$/);
    expect(all()).toEqual(before);
  }
  chmodSync(lock, 0o600);
  rmSync(copies, { recursive: true });
  writeFileSync(copies, "");
  expect(await run([])).toEqual(spoken(1, /^Specula cannot look into [^\n]+own-backups \(ENOTDIR\), so it cannot say which copies there are\.\n$/));
}, 60_000);

test.concurrent("a backup of a world that is newer than the copy stays, and is in the list again", async (it) => {
  const { path, file, run } = await open(it);
  const backup = join(path, "backups", "survival", "7.tar.gz");
  mkdirSync(join(backup, ".."), { recursive: true });
  writeFileSync(backup, "a world");
  expect((await run([NAME])).code).toBe(0);
  await specula(it, path);
  const rows = () => {
    const db = new Database(file, { readonly: true });
    const found = db.prepare("SELECT server, number FROM backups").raw().all();
    db.close();
    return found;
  };
  await it.expect.poll(rows).toEqual([["survival", 7]]);
  expect(readFileSync(backup, "utf8")).toBe("a world");
}, 60_000);

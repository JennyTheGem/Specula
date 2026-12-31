import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { folder, lastEntry, runCommand, withAccounts, type Test } from "./testCommand.ts";

type Typed = Parameters<typeof runCommand>[2]["typed"];

function open(it: Test) {
  const { path, file } = folder(it);
  const db = withAccounts(file);
  it.onTestFinished(() => void db.close());
  const read = () => ({ owner: db.prepare("SELECT account FROM owner").pluck().get(), admins: db.prepare("SELECT id FROM accounts WHERE admin = 1 ORDER BY id").pluck().all(), others: db.prepare("SELECT id FROM accounts WHERE coOwner = 1").pluck().all() });
  return { file, db, read, setOwner: (typed: Typed, ...args: string[]) => runCommand("set-owner", args, { DATA_DIR: path, typed }) };
}

// Several at the same moment: most of the time is the start of the command.
test.concurrent("with a yes the admin is the main owner, the old one another owner, and sessions stay", async (it) => {
  const { db, read, setOwner } = open(it);
  db.exec("INSERT INTO sessions VALUES ('1', zeroblob(32), 'o', 0, 0, 0, '192.0.2.1', NULL, NULL)");
  for (const answer of ["no", "", null]) {
    expect(await setOwner(answer, "adam")).toEqual({ code: 1, output: expect.stringMatching(/adam the main owner in place of olivia, who stays an owner, but not the main one\..*Nothing was changed\./s) });
  }
  expect([read(), lastEntry(db)]).toEqual([{ owner: "o", admins: ["a"], others: [] }, undefined]);
  const { code, output } = await setOwner("yes", "ADAM");
  expect([code, output]).toEqual([0, expect.stringContaining("Done. adam is the main owner now, olivia is still an owner, but not the main one.")]);
  expect(output).not.toContain("Someone else");
  expect(read()).toEqual({ owner: "a", admins: ["a", "o"], others: ["o"] });
  expect(lastEntry(db)).toEqual({ kind: "handedOver", account: null, name: "script", details: '{"account":"adam"}' });
  expect(db.prepare("SELECT account FROM sessions").pluck().all()).toEqual(["o"]);
  // And back, to one whose password someone else knows.
  db.exec("UPDATE accounts SET ownPassword = 0 WHERE id = 'o'");
  expect((await setOwner("yes", "olivia")).output.split("Someone else set the password of olivia")).toHaveLength(3);
  // Who was another owner before is none beside being the main one.
  expect(read()).toEqual({ owner: "o", admins: ["a", "o"], others: ["a"] });
}, 30_000);

test.concurrent("nobody but an overall admin or another owner can become it, and only after the setup", async (it) => {
  const { file, db, setOwner } = open(it);
  db.pragma("wal_checkpoint(TRUNCATE)");
  const before = readFileSync(file);
  for (const [args, text] of [
    [[], /^Usage: npm run set-owner /],
    [["adam", "yes"], /^Usage: /],
    [["--yes"], /^Usage: /],
    [["nobody"], /^There is no account with the name nobody\.\n$/],
    [["mira.k-1_x"], /^Mira\.K-1_x is no overall admin/],
    [["olivia"], /^olivia is the main owner already\.\n$/],
  ] as const) expect(await setOwner("yes", ...args), String(args)).toEqual({ code: 1, output: expect.stringMatching(text) });
  db.pragma("wal_checkpoint(TRUNCATE)");
  expect(readFileSync(file).equals(before)).toBe(true);
  db.exec("DELETE FROM owner");
  expect(await setOwner("yes", "adam")).toEqual({ code: 1, output: expect.stringMatching(/^Specula has no main owner yet/) });
  // A fresh install has no accounts either.
  db.exec("DELETE FROM accounts");
  expect(await setOwner("yes", "adam")).toEqual({ code: 1, output: expect.stringMatching(/^Specula has no main owner yet/) });
  expect(db.prepare("SELECT count(*) FROM owner").pluck().get()).toBe(0);
}, 30_000);

test.concurrent("what changed while the question was open counts", async (it) => {
  const { db, read, setOwner } = open(it);
  const meanwhile = (sql: string) => () => (db.exec(sql), "yes");
  expect(await setOwner(meanwhile("UPDATE accounts SET ownPassword = 0 WHERE id = 'a'"), "adam")).toEqual({ code: 1, output: expect.stringContaining("changed meanwhile") });
  expect(await setOwner(meanwhile("UPDATE owner SET account = 'm'"), "adam")).toEqual({ code: 1, output: expect.stringContaining("changed meanwhile") });
  expect(await setOwner(meanwhile("UPDATE accounts SET admin = 0 WHERE id = 'a'"), "adam")).toEqual({ code: 1, output: expect.stringContaining("adam is no overall admin") });
  expect([read(), lastEntry(db)]).toEqual([{ owner: "m", admins: [], others: [] }, undefined]);
}, 30_000);

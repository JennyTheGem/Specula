import { readFileSync } from "node:fs";
import { expect, onTestFinished, test } from "vitest";
import { folder, lastEntry, runCommand, withAccounts } from "./testCommand.ts";

type Typed = Parameters<typeof runCommand>[2]["typed"];

function open() {
  const { path, file } = folder();
  const db = withAccounts(file);
  onTestFinished(() => void db.close());
  const read = () => ({ owner: db.prepare("SELECT account FROM owner").pluck().get(), admins: db.prepare("SELECT id FROM accounts WHERE admin = 1 ORDER BY id").pluck().all() });
  return { file, db, read, setOwner: (typed: Typed, ...args: string[]) => runCommand("set-owner", args, { DATA_DIR: path, typed }) };
}

test("with a yes the admin is the owner, the old one an admin, and sessions stay", async () => {
  const { db, read, setOwner } = open();
  db.exec("INSERT INTO sessions VALUES ('1', zeroblob(32), 'o', 0, 0, 0, '192.0.2.1', NULL, NULL)");
  for (const answer of ["no", "", null]) {
    expect(await setOwner(answer, "adam")).toEqual({ code: 1, output: expect.stringMatching(/adam the owner in place of olivia.*Nothing was changed\./s) });
  }
  expect([read(), lastEntry(db)]).toEqual([{ owner: "o", admins: ["a"] }, undefined]);
  const { code, output } = await setOwner("yes", "ADAM");
  expect([code, output]).toEqual([0, expect.stringContaining("Done. adam is the owner now, olivia is an admin.")]);
  expect(output).not.toContain("Someone else");
  expect(read()).toEqual({ owner: "a", admins: ["a", "o"] });
  expect(lastEntry(db)).toEqual({ kind: "handedOver", account: null, name: "script", details: '{"account":"adam"}' });
  expect(db.prepare("SELECT account FROM sessions").pluck().all()).toEqual(["o"]);
  // And back, to one whose password someone else knows.
  db.exec("UPDATE accounts SET ownPassword = 0 WHERE id = 'o'");
  expect((await setOwner("yes", "olivia")).output.split("Someone else set the password of olivia")).toHaveLength(3);
  expect(read().owner).toBe("o");
}, 30_000);

test("nobody but another admin can become it, and only after the setup", async () => {
  const { file, db, setOwner } = open();
  db.pragma("wal_checkpoint(TRUNCATE)");
  const before = readFileSync(file);
  for (const [args, text] of [
    [[], /^Usage: npm run set-owner /],
    [["adam", "yes"], /^Usage: /],
    [["--yes"], /^Usage: /],
    [["nobody"], /^There is no account with the name nobody\.\n$/],
    [["mira.k-1_x"], /^Mira\.K-1_x is no overall admin/],
    [["olivia"], /^olivia is the owner already\.\n$/],
  ] as const) expect(await setOwner("yes", ...args), String(args)).toEqual({ code: 1, output: expect.stringMatching(text) });
  db.pragma("wal_checkpoint(TRUNCATE)");
  expect(readFileSync(file).equals(before)).toBe(true);
  db.exec("DELETE FROM owner");
  expect(await setOwner("yes", "adam")).toEqual({ code: 1, output: expect.stringMatching(/^Specula has no owner yet/) });
  // A fresh install has no accounts either.
  db.exec("DELETE FROM accounts");
  expect(await setOwner("yes", "adam")).toEqual({ code: 1, output: expect.stringMatching(/^Specula has no owner yet/) });
  expect(db.prepare("SELECT count(*) FROM owner").pluck().get()).toBe(0);
}, 30_000);

test("what changed while the question was open counts", async () => {
  const { db, read, setOwner } = open();
  const meanwhile = (sql: string) => () => (db.exec(sql), "yes");
  expect(await setOwner(meanwhile("UPDATE accounts SET ownPassword = 0 WHERE id = 'a'"), "adam")).toEqual({ code: 1, output: expect.stringContaining("changed meanwhile") });
  expect(await setOwner(meanwhile("UPDATE owner SET account = 'm'"), "adam")).toEqual({ code: 1, output: expect.stringContaining("changed meanwhile") });
  expect(await setOwner(meanwhile("UPDATE accounts SET admin = 0 WHERE id = 'a'"), "adam")).toEqual({ code: 1, output: expect.stringContaining("adam is no overall admin") });
  expect([read(), lastEntry(db)]).toEqual([{ owner: "m", admins: [] }, undefined]);
}, 30_000);

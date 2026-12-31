import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import Database from "better-sqlite3";
import { expect, test } from "vitest";
import { openDb } from "../db.ts";
import { openSecretBox } from "../secretBox.ts";
import { folder, runCommand } from "./testCommand.ts";

const newKey = () => randomBytes(32).toString("base64");

const run = (DATA_DIR: string, key: string, typed: string | null) => runCommand("forget-secrets", [], { DATA_DIR, typed, ["SECRET_KEY"]: key });

/** A database with an account and a bot token, locked with key. */
function filled(file: string, key: string) {
  const db = openDb(file);
  const box = openSecretBox(db, key);
  db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'mira', 'x', 0, 0, 0)").run();
  db.prepare("INSERT INTO secrets VALUES ('botToken', ?)").run(box.seal("a-bot-token", "botToken"));
  db.close();
}

const read = (file: string) => {
  const db = new Database(file, { readonly: true });
  const found = { purposes: db.prepare("SELECT purpose FROM secrets ORDER BY purpose").pluck().all(), accounts: db.prepare("SELECT name FROM accounts").pluck().all() };
  db.close();
  return found;
};

// Several at the same moment: most of the time is the start of the command.
test.concurrent("with a yes the secrets of the old key go, the accounts stay and the new key fits", async (it) => {
  const { path, file } = folder(it);
  const [old, next] = [newKey(), newKey()];
  filled(file, old);
  for (const answer of ["no", "", null]) {
    expect(await run(path, next, answer)).toMatchObject({ code: 1, output: expect.stringContaining("Nothing was deleted.") });
  }
  expect(read(file)).toEqual({ purposes: ["botToken", "check"], accounts: ["mira"] });
  expect(await run(path, next, "yes")).toMatchObject({ code: 0, output: expect.stringContaining("Done.") });
  expect(read(file)).toEqual({ purposes: ["check"], accounts: ["mira"] });
  const db = openDb(file);
  it.onTestFinished(() => void db.close());
  expect(() => openSecretBox(db, old)).toThrow("not the one");
  openSecretBox(db, next);
}, 30_000);

test.concurrent("it says how many have two-factor on before the question, and what they have to do after it", async (it) => {
  const { path, file } = folder(it);
  filled(file, newKey());
  const next = newKey();
  expect((await run(path, next, "no")).output).not.toContain("wo-factor");
  const db = openDb(file);
  it.onTestFinished(() => void db.close());
  db.exec("INSERT INTO twoFactor VALUES ('a', 0); INSERT INTO secrets VALUES ('twoFactor a', x'00')");
  expect((await run(path, next, "no")).output).toContain("1 account has two-factor sign in on");
  db.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('b', 'adam', 'x', 0, 0, 0); INSERT INTO twoFactor VALUES ('b', 0)");
  const { code, output } = await run(path, next, "yes");
  expect([code, output]).toEqual([0, expect.stringMatching(/2 accounts have two-factor sign in on.*Type "yes".*\n.*recovery code/)]);
  expect(db.prepare("SELECT account FROM twoFactor ORDER BY account").pluck().all()).toEqual(["a", "b"]);
  expect(read(file).purposes).toEqual(["check"]);
}, 30_000);

test.concurrent("with the right key, a broken one or no database of this version it changes nothing", async (it) => {
  const { path, file } = folder(it);
  const key = newKey();
  expect(await run(path, key, "yes")).toMatchObject({ code: 1, output: expect.stringContaining("no database") });
  expect(existsSync(file)).toBe(false);
  filled(file, key);
  expect(await run(path, key, "yes")).toMatchObject({ code: 0, output: expect.stringContaining("nothing was deleted") });
  expect(await run(path, key.slice(1), "yes")).toMatchObject({ code: 1, output: expect.stringContaining("not 32 bytes") });
  const db = new Database(file);
  db.pragma("user_version = 1");
  db.close();
  expect(await run(path, newKey(), "yes")).toMatchObject({ code: 1, output: expect.stringContaining("another version") });
  expect(read(file)).toEqual({ purposes: ["botToken", "check"], accounts: ["mira"] });
}, 30_000);

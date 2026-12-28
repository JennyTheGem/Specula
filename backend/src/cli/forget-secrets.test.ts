import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { expect, onTestFinished, test } from "vitest";
import { openDb } from "../db.ts";
import { openSecretBox } from "../secretBox.ts";

const newKey = () => randomBytes(32).toString("base64");

function folder() {
  const path = mkdtempSync(join(tmpdir(), "specula-cli-"));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return { path, file: join(path, "specula.db") };
}

/** The real command. typed: what someone answers, null for nobody there. */
async function run(DATA_DIR: string, key: string, typed: string | null) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("forget-secrets.ts", import.meta.url))], {
    env: { ...process.env, HOST: "", PORT: "", PUBLISHED_ON: "", PUBLIC_URL: "", TRUSTED_PROXY: "", ALLOW_PLAIN_HTTP: "", DATA_DIR, ["SECRET_KEY"]: key },
  });
  let output = "";
  child.stdout.on("data", (text) => (output += text));
  child.stderr.on("data", (text) => (output += text));
  child.stdin.on("error", () => {});
  child.stdin.end(typed === null ? "" : `${typed}\n`);
  const code = await new Promise((resolve) => child.once("close", resolve));
  return { code, output };
}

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

test("with a yes the secrets of the old key go, the accounts stay and the new key fits", async () => {
  const { path, file } = folder();
  const [old, next] = [newKey(), newKey()];
  filled(file, old);
  for (const answer of ["no", "", null]) {
    expect(await run(path, next, answer)).toMatchObject({ code: 1, output: expect.stringContaining("Nothing was deleted.") });
  }
  expect(read(file)).toEqual({ purposes: ["botToken", "check"], accounts: ["mira"] });
  expect(await run(path, next, "yes")).toMatchObject({ code: 0, output: expect.stringContaining("Done.") });
  expect(read(file)).toEqual({ purposes: ["check"], accounts: ["mira"] });
  const db = openDb(file);
  onTestFinished(() => void db.close());
  expect(() => openSecretBox(db, old)).toThrow("not the one");
  openSecretBox(db, next);
}, 30_000);

test("with the right key, a broken one or no database of this version it changes nothing", async () => {
  const { path, file } = folder();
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

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TestContext } from "vitest";
import { openDb } from "../db.ts";

/** What a test clears up with. Its own, since several run at the same moment. */
export type Test = Pick<TestContext, "onTestFinished">;

export function folder({ onTestFinished }: Test) {
  const path = mkdtempSync(join(tmpdir(), "specula-cli-"));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return { path, file: join(path, "specula.db") };
}

/** typed: what someone answers, null for nobody there. As a function it runs once the question is asked. */
type Given = { DATA_DIR: string; ["SECRET_KEY"]?: string; typed?: string | null | (() => string) };

/** The real command in a process of its own. */
export async function runCommand(name: string, args: string[], { typed = null, ...env }: Given) {
  const child = spawn(process.execPath, [fileURLToPath(new URL(`${name}.ts`, import.meta.url)), ...args], {
    env: { ...process.env, HOST: "", PORT: "", PUBLISHED_ON: "", PUBLIC_URL: "", TRUSTED_PROXY: "", ALLOW_PLAIN_HTTP: "", ["SECRET_KEY"]: "", BOT_PORT: "", BOT_HOST: "", ["BOT_SECRET"]: "", ...env },
  });
  let output = "";
  let asked = false;
  const answer = (text: string | null) => child.stdin.end(text === null ? "" : `${text}\n`);
  child.stdout.on("data", (text) => {
    output += text;
    if (typeof typed !== "function" || asked || !output.includes('Type "yes"')) return;
    asked = true;
    answer(typed());
  });
  child.stderr.on("data", (text) => (output += text));
  child.stdin.on("error", () => {});
  if (typeof typed !== "function") answer(typed);
  const code = await new Promise((resolve) => child.once("close", resolve));
  return { code, output };
}

/** Accounts for the commands: olivia is the owner, adam an admin, mira a moderator, --help nobody special. */
export function withAccounts(file: string) {
  const db = openDb(file);
  const add = db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES (?, ?, 'x', ?, 1, 0)");
  for (const [id, name, admin] of [["o", "olivia", 0], ["a", "adam", 1], ["m", "Mira.K-1_x", 0], ["h", "--help", 0]]) add.run(id, name, admin);
  db.exec("INSERT INTO owner VALUES (1, 'o'); INSERT INTO servers (id, name, type, version, memory, createdAt, removedAt) VALUES ('survival', 'Survival', 'Fabric', '1.21.11', 4, 0, NULL); INSERT INTO roles VALUES ('m', 'survival', 'moderator')");
  return db;
}
export const lastEntry = (db: ReturnType<typeof openDb>) => db.prepare("SELECT kind, account, name, details FROM activity ORDER BY id DESC").get();

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { expect, onTestFinished, test } from "vitest";
import { SECRET_KEY } from "./testParts.ts";

/** The real process on a free port. Windows has no SIGTERM to catch, so a message stands in for it. */
async function run(env: Record<string, string> = {}, given?: string) {
  const folder = given ?? mkdtempSync(join(tmpdir(), "specula-main-"));
  const signal = 'data:text/javascript,process.once("message", (name) => { process.disconnect(); process.emit(name); }); process.channel.unref();';
  const child = spawn(process.execPath, ["--import", signal, fileURLToPath(new URL("main.ts", import.meta.url))], {
    env: { ...process.env, HOST: "", PORT: "0", PUBLISHED_ON: "", PUBLIC_URL: "", TRUSTED_PROXY: "", ALLOW_PLAIN_HTTP: "", DATA_DIR: folder, SECRET_KEY, ...env },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let output = "";
  child.stdout!.on("data", (text) => (output += text));
  child.stderr!.on("data", (text) => (output += text));
  const ended = new Promise<number | null>((resolve) => child.once("close", resolve));
  onTestFinished(async () => {
    child.kill();
    await ended;
    if (!given) rmSync(folder, { recursive: true, force: true });
  });
  const port = () => Number(/listening at http:\/\/127\.0\.0\.1:(\d+)/.exec(output)?.[1]);
  await Promise.race([expect.poll(port, { timeout: 15_000 }).toBeGreaterThan(0).catch(() => {}), ended]);
  return { port: port(), child, ended, folder, output: () => output };
}

test("it answers, and ends within 5 s with the database closed, even with a connection that never ends", async () => {
  const { port, child, ended, folder, output } = await run();
  const health = async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  expect(await health()).toEqual({ ok: true });
  const half = connect(port, "127.0.0.1").on("error", () => {});
  onTestFinished(() => void half.destroy());
  await new Promise<void>((resolve) => half.write("GET /api/health HTTP/1.1\r\nHost: localhost\r\nX-Half", () => resolve()));
  await health();
  expect(existsSync(join(folder, "specula.db-wal"))).toBe(true);
  const asked = performance.now();
  child.send("SIGTERM");
  expect(await ended, output()).toBe(0);
  expect(performance.now() - asked).toBeLessThan(5000);
  // SQLite removes it when the last connection closes.
  expect(existsSync(join(folder, "specula.db-wal"))).toBe(false);
}, 30_000);

test("an open stream does not keep it from ending", async () => {
  const { port, child, ended, folder, output } = await run();
  const token = "a".repeat(43);
  const db = new Database(join(folder, "specula.db"));
  db.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'olivia', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'a')");
  db.prepare("INSERT INTO sessions (id, tokenHash, account, signedInAt, usedAt, confirmedAt, address) VALUES ('s', ?, 'a', @now, @now, @now, '')").run(createHash("sha256").update(token).digest(), { now: Date.now() });
  db.close();
  const { body } = await fetch(`http://127.0.0.1:${port}/api/events`, { headers: { cookie: `specula=${token}` } });
  const reader = body!.pipeThrough(new TextDecoderStream()).getReader();
  expect((await reader.read()).value).toContain('"type":"owner"');
  const asked = performance.now();
  child.send("SIGTERM");
  expect(await ended, output()).toBe(0);
  expect(performance.now() - asked).toBeLessThan(2000);
  expect(existsSync(join(folder, "specula.db-wal"))).toBe(false);
}, 30_000);

test("the log has a line only for what failed, with the route and never the address, which can hold the token of a link", async () => {
  const { port, folder, output } = await run();
  for (const path of ["join/a-mark?token=a-mark", "%a-mark", "api/health?a-mark"]) await fetch(`http://127.0.0.1:${port}/${path}`);
  const db = new Database(join(folder, "specula.db"));
  db.exec("DROP TABLE sessions");
  db.close();
  const { status } = await fetch(`http://127.0.0.1:${port}/api/session?a-mark`, { headers: { cookie: `specula=${"a".repeat(43)}` } });
  expect(status).toBe(500);
  await expect.poll(output).toContain('"req":{"method":"GET","address":"127.0.0.1","route":"/api/session"}');
  expect(output().match(/"level":/g)).toHaveLength(2);
  expect(output()).not.toMatch(/a-mark|aaaa/);
}, 30_000);

const CODE = /^Setup code: ([A-Z2-9]{4}-[A-Z2-9]{4})\. /gm;
const codesIn = (output: string) => [...output.matchAll(CODE)].map(([, code]) => code);

test("each start says one new code in a line of its own, a failed one ends no code, and with an owner there is none", async () => {
  const first = await run();
  await expect.poll(() => codesIn(first.output())).toHaveLength(1);
  const db = new Database(join(first.folder, "specula.db"));
  onTestFinished(() => void db.close());
  const hash = () => db.prepare("SELECT hash FROM setupCode").pluck().get();
  const before = hash();
  const second = await run({ PORT: String(first.port) }, first.folder);
  expect(await second.ended).not.toBe(0);
  expect([codesIn(second.output()), hash()]).toEqual([[], before]);

  const third = await run({}, first.folder);
  await expect.poll(() => codesIn(third.output())).toHaveLength(1);
  expect(codesIn(third.output())).not.toEqual(codesIn(first.output()));
  expect(hash()).not.toEqual(before);

  db.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'olivia', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'a')");
  const fourth = await run({}, first.folder);
  await expect.poll(hash).toBeUndefined();
  expect(fourth.output()).not.toContain("Setup code");
}, 60_000);

test("a wrong setting stops the start with one plain sentence", async () => {
  const { ended, output } = await run({ PORT: "many" });
  expect(await ended).toBe(1);
  expect(output().trim()).toBe("PORT has to be a number from 0 to 65535.");
}, 30_000);

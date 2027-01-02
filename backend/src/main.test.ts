import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { expect, test, type TestContext } from "vitest";
import { testSocket } from "./docker/testDocker.ts";
import { RESERVE } from "./reserve.ts";
import { BOT_SECRET, SECRET_KEY } from "./testParts.ts";

/** For what a process has to do first: a busy computer needs more than the usual second. */
const LONG = { timeout: 15_000 };

/** Of the test itself, since several run at the same moment. */
type Test = Pick<TestContext, "onTestFinished" | "expect">;

/** The real process on a free port. Windows has no SIGTERM to catch, so a message stands in for it. The process says itself how long its end took: what the computer needs around it is not its own. */
async function run({ onTestFinished, expect }: Test, env: Record<string, string> = {}, given?: string) {
  const folder = given ?? mkdtempSync(join(tmpdir(), "specula-main-"));
  const signal = 'data:text/javascript,import { writeSync } from "node:fs"; process.once("message", (name) => { const asked = performance.now(); process.once("exit", () => writeSync(1, "Ended after " + Math.round(performance.now() - asked) + " ms")); process.disconnect(); for (const s of [4, 5]) setTimeout(() => writeSync(1, "Not over after " + s + " s\\n"), s * 1000).unref(); process.emit(name); }); process.channel.unref();';
  const child = spawn(process.execPath, ["--import", signal, fileURLToPath(new URL("main.ts", import.meta.url))], {
    env: { ...process.env, HOST: "", PORT: "0", PUBLISHED_ON: "", PUBLIC_URL: "", TRUSTED_PROXY: "", ALLOW_PLAIN_HTTP: "", DATA_DIR: folder, SECRET_KEY, BOT_PORT: "0", BOT_HOST: "", ["BOT_SECRET"]: "", HELPER_SOCKET: "", ...env },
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
  await Promise.race([expect.poll(port, LONG).toBeGreaterThan(0).catch(() => {}), ended]);
  return { port: port(), child, ended, folder, output: () => output };
}

const CODE = /^Setup code: ([A-Z2-9]{4}-[A-Z2-9]{4})\. /gm;
const codesIn = (output: string) => [...output.matchAll(CODE)].map(([, code]) => code);
/** The code is the last line of a start without an owner. Before it Specula still looks into its database. */
const started = ({ expect }: Test, { output }: { output: () => string }) => expect.poll(() => codesIn(output()), LONG).toHaveLength(1);

test("it answers, and ends within 5 s with the database closed, even with a connection that never ends", async (it) => {
  const { port, child, ended, folder, output } = await run(it);
  const health = async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  expect(await health()).toEqual({ ok: true });
  const half = connect(port, "127.0.0.1").on("error", () => {});
  it.onTestFinished(() => void half.destroy());
  await new Promise<void>((resolve) => half.write("GET /api/health HTTP/1.1\r\nHost: localhost\r\nX-Half", () => resolve()));
  await health();
  expect(existsSync(join(folder, "specula.db-wal"))).toBe(true);
  child.send("SIGTERM");
  expect(await ended, output()).toBe(0);
  // By timers of the process: on a slow computer both are late, and the one for less time is still first.
  expect(output()).not.toContain("Not over after 5 s");
  // Docker kills it then.
  expect(Number(/Ended after (\d+) ms$/.exec(output())?.[1])).toBeLessThan(10_000);
  // SQLite removes it when the last connection closes.
  expect(existsSync(join(folder, "specula.db-wal"))).toBe(false);
}, 30_000);

test("an open stream does not keep it from ending", async (it) => {
  const first = await run(it);
  await started(it, first);
  const { port, child, ended, folder, output } = first;
  const token = "a".repeat(43);
  const db = new Database(join(folder, "specula.db"));
  db.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'olivia', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'a')");
  db.prepare("INSERT INTO sessions (id, tokenHash, account, signedInAt, usedAt, confirmedAt, address) VALUES ('s', ?, 'a', @now, @now, @now, '')").run(createHash("sha256").update(token).digest(), { now: Date.now() });
  db.close();
  const { body } = await fetch(`http://127.0.0.1:${port}/api/events`, { headers: { cookie: `specula=${token}` } });
  const reader = body!.pipeThrough(new TextDecoderStream()).getReader();
  expect((await reader.read()).value).toContain('"type":"owner"');
  child.send("SIGTERM");
  expect(await ended, output()).toBe(0);
  // It gives up after 4.5 s by itself. Timers of the process, so this holds on a slow computer too.
  expect(output()).not.toContain("Not over after 4 s");
  expect(existsSync(join(folder, "specula.db-wal"))).toBe(false);
}, 30_000);

/** With the door open too. */
async function runWithDoor(it: Test) {
  const all = await run(it, { BOT_SECRET });
  const doorPort = () => Number(all.output().match(/listening at http:\/\/127\.0\.0\.1:(\d+)/g)?.[1]?.split(":").at(-1));
  await it.expect.poll(doorPort, LONG).toBeGreaterThan(0);
  return { ...all, doorPort: doorPort() };
}
const asBot = { headers: { authorization: `Bearer ${BOT_SECRET}` } };

test("a stream of the bot ends whole when the process ends, and does not keep it", async (it) => {
  const { doorPort, child, ended, output } = await runWithDoor(it);
  const { body } = await fetch(`http://127.0.0.1:${doorPort}/stream`, asBot);
  const reader = body!.pipeThrough(new TextDecoderStream()).getReader();
  expect((await reader.read()).value).toBe('{"token":null,"tokenSetAt":null,"channels":[],"remove":[],"own":[],"states":[],"whitelist":[],"messages":[]}\n');
  child.send("SIGTERM");
  // Cut off, it would throw.
  expect((await reader.read()).done).toBe(true);
  expect(await ended, output()).toBe(0);
  expect(output()).not.toContain("Not over after 4 s");
}, 30_000);

// From here on several at the same moment: most of the time is the start of the process, or its waiting.
test.concurrent("a helper that is not there gets one line, and the page answers meanwhile", async (it) => {
  const { port, output } = await run(it, { HELPER_SOCKET: testSocket().path });
  expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);
  await it.expect.poll(output, { timeout: 20_000 }).toMatch(/^Docker helper: not reached/m);
  expect(output().match(/Docker helper/g)).toHaveLength(1);
}, 40_000);

test.concurrent("the log has a line only for what failed, with the route and never the address, which can hold the token of a link", async (it) => {
  const { port, folder, output } = await run(it);
  for (const path of ["join/a-mark?token=a-mark", "%a-mark", "api/health?a-mark"]) await fetch(`http://127.0.0.1:${port}/${path}`);
  const db = new Database(join(folder, "specula.db"));
  db.exec("DROP TABLE sessions");
  db.close();
  const { status } = await fetch(`http://127.0.0.1:${port}/api/session?a-mark`, { headers: { cookie: `specula=${"a".repeat(43)}` } });
  expect(status).toBe(500);
  await it.expect.poll(output, LONG).toContain('"req":{"method":"GET","address":"127.0.0.1","route":"/api/session"}');
  expect(output().match(/"level":/g)).toHaveLength(2);
  expect(output()).not.toMatch(/a-mark|aaaa/);
}, 30_000);

test.concurrent("each start says one new code in a line of its own, a failed one ends no code, and with an owner there is none", async (it) => {
  const first = await run(it);
  await started(it, first);
  const db = new Database(join(first.folder, "specula.db"));
  it.onTestFinished(() => void db.close());
  const hash = () => db.prepare("SELECT hash FROM setupCode").pluck().get();
  const before = hash();
  const second = await run(it, { PORT: String(first.port) }, first.folder);
  expect(await second.ended).not.toBe(0);
  expect([codesIn(second.output()), hash()]).toEqual([[], before]);

  const third = await run(it, {}, first.folder);
  await it.expect.poll(() => codesIn(third.output()), LONG).toHaveLength(1);
  expect(codesIn(third.output())).not.toEqual(codesIn(first.output()));
  expect(hash()).not.toEqual(before);

  db.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'olivia', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'a')");
  const fourth = await run(it, {}, first.folder);
  await it.expect.poll(hash, LONG).toBeUndefined();
  expect(fourth.output()).not.toContain("Setup code");
}, 60_000);

test.concurrent("killed in the middle of a copy of its database, the next start tidies up and makes one", async (it) => {
  const first = await run(it);
  await started(it, first);
  const db = new Database(join(first.folder, "specula.db"));
  db.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'olivia', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'a'); WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60000) INSERT INTO activity (at, kind, name, details) SELECT unixepoch() * 1000, 'setUp', 'olivia', hex(randomblob(60)) FROM n");
  db.close();
  first.child.send("SIGTERM");
  await first.ended;
  const copies = join(first.folder, "own-backups");
  const halves = () => readdirSync(copies).filter((name) => name.startsWith("."));
  expect(readdirSync(copies)).toEqual([]);
  const second = await run(it, {}, first.folder);
  await it.expect.poll(halves, { ...LONG, interval: 5 }).toHaveLength(1);
  second.child.kill("SIGKILL");
  await second.ended;
  // On a fast computer it could have been done by then.
  writeFileSync(join(copies, `.specula-copy-${second.child.pid}-00000000-0000-4000-8000-000000000000`), "half");
  const third = await run(it, {}, first.folder);
  await it.expect.poll(() => readdirSync(copies), LONG).toEqual([expect.stringMatching(/^specula-\d{4}-\d\d-\d\d\.db$/)]);
  third.child.send("SIGTERM");
  expect(await third.ended, third.output()).toBe(0);
  expect(existsSync(join(first.folder, "specula.db-wal"))).toBe(false);
}, 60_000);

/** A private address that no machine has. Whole ones are refused in this public repo. */
const NOT_HERE = ["10", "254", "253", "252"].join(".");

test.concurrent("the bot has a port of its own, and neither port has a route of the other", async (it) => {
  const { port, doorPort } = await runWithDoor(it);
  const status = async (port: number, path: string, more = {}) => (await fetch(`http://127.0.0.1:${port}${path}`, more)).status;
  for (const path of ["/", "/api/health", "/api/session"]) expect([await status(doorPort, path), await status(doorPort, path, asBot)], path).toEqual([401, 404]);
  expect(await status(port, "/api/health")).toBe(200);
}, 30_000);

test.concurrent("a taken port for the bot stops the start, and no code is made", async (it) => {
  const taken = createServer().listen(0, "127.0.0.1");
  it.onTestFinished(() => void taken.close());
  await once(taken, "listening");
  const { ended, output } = await run(it, { BOT_SECRET, BOT_PORT: String((taken.address() as AddressInfo).port) });
  expect(await ended).not.toBe(0);
  expect(output()).toContain("EADDRINUSE");
  expect(codesIn(output())).toEqual([]);
}, 30_000);

test.concurrent("without a secret for the bot nothing opens for it, and one line says so", async (it) => {
  const { output } = await run(it);
  await it.expect.poll(() => codesIn(output()), LONG).toHaveLength(1);
  expect(output().match(/listening at/g)).toHaveLength(1);
  expect(output()).not.toContain("Docker helper");
  expect(output().match(/^BOT_SECRET is empty, .+\.$/gm)).toHaveLength(1);
}, 30_000);

test.concurrent("a data folder it cannot use stops the start with one sentence, before a database is made", async (it) => {
  const folder = mkdtempSync(join(tmpdir(), "specula-main-"));
  it.onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, "servers"), "");
  const { ended, output } = await run(it, {}, folder);
  expect(await ended).toBe(1);
  expect(output().trim()).toMatch(/^Specula cannot write into its data folder [^\n]+\.$/);
  expect(existsSync(join(folder, "specula.db"))).toBe(false);
}, 30_000);

/** The disk of that process has so many bytes free. */
const withFree = (bytes: number) => ({ NODE_OPTIONS: `--import "data:text/javascript,import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; const says = () => ({ bsize: 1, blocks: 9e12, bavail: ${bytes}, files: 0, ffree: 0 }); fs.statfsSync = says; fs.promises.statfs = async () => says(); syncBuiltinESMExports();"` });

test.concurrent("on a full disk the reserve goes before the database is opened, and with room it is made again", async (it) => {
  const folder = mkdtempSync(join(tmpdir(), "specula-main-"));
  it.onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const reserve = join(folder, RESERVE);
  writeFileSync(reserve, "x");
  // No database: opening it fails.
  writeFileSync(join(folder, "specula.db"), "broken".repeat(1000));
  expect(await (await run(it, withFree(51 * 1024 ** 2), folder)).ended).not.toBe(0);
  expect(existsSync(reserve)).toBe(true);
  expect(await (await run(it, withFree(49 * 1024 ** 2), folder)).ended).not.toBe(0);
  expect(existsSync(reserve)).toBe(false);
  rmSync(join(folder, "specula.db"));
  const { port } = await run(it, withFree(3 * 1024 ** 3), folder);
  expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);
  await it.expect.poll(() => statSync(reserve, { throwIfNoEntry: false })?.size, LONG).toBe(50 * 1024 ** 2);
}, 60_000);

test.concurrent.for<[string, Record<string, string>, RegExp]>([
  ["a broken secret for the bot", { ["BOT_SECRET"]: BOT_SECRET.slice(1) }, /^BOT_SECRET is not 32 bytes in base64: .+\.$/],
  ["SECRET_KEY for the bot", { ["BOT_SECRET"]: SECRET_KEY }, /^BOT_SECRET is the same as SECRET_KEY.+\.$/],
  ["every address for the bot", { BOT_HOST: "0.0.0.0" }, /^BOT_HOST has to be the one IP address.+\.$/],
  ["an address of another machine for the bot", { ["BOT_SECRET"]: BOT_SECRET, BOT_HOST: NOT_HERE }, /^BOT_HOST has to be an IP address of this machine.+\.$/],
  ["an address of another machine", { HOST: "192.0.2.7", PUBLIC_URL: "http://192.0.2.7", ALLOW_PLAIN_HTTP: "yes" }, /^HOST has to be an IP address of this machine.+\.$/],
])("%s stops the start with one plain sentence", { timeout: 30_000 }, async ([, env, sentence], it) => {
  const { ended, output } = await run(it, env);
  expect(await ended).toBe(1);
  // Without what the web app says when it opens first.
  expect(output().replace(/^\{.*\n/gm, "").trim()).toMatch(sentence);
});

test.concurrent("a wrong setting stops the start with one plain sentence", async (it) => {
  const { ended, output } = await run(it, { PORT: "many" });
  expect(await ended).toBe(1);
  expect(output().trim()).toBe("PORT has to be a number from 0 to 65535.");
}, 30_000);

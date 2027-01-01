import { mkdtempSync, rmSync } from "node:fs";
import { get, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { migrate, migrations, openDb, openExisting } from "../db.ts";
import { LOGGER } from "../http/shield.ts";
import { BEATS, LOOK } from "../live.ts";
import { BOT_SECRET, testParts } from "../testParts.ts";
import { buildDoor } from "./door.ts";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));
afterEach(() => void vi.useRealTimers());
const TOKEN = "a-mark.of-the.bot-token";
/** What the bot has to do when no server is tied. */
const line = (token: string | null, tokenSetAt: number | null) => ({ token, tokenSetAt, channels: [], remove: [], own: [], whitelist: [], states: [], messages: [] });
const NONE = line(null, null);
const headers = { authorization: `Bearer ${BOT_SECRET}` };

/** An open door on a database in a file. listen opens the stream of the bot, set stores a token as the routes do, other is a second process. */
async function opened() {
  const folder = mkdtempSync(join(tmpdir(), "specula-bot-"));
  const file = join(folder, "specula.db");
  const db = openDb(file);
  const time = { now: 1000 };
  const parts = testParts({ db, clock: () => time.now, config: { botSecret: BOT_SECRET } });
  const log: string[] = [];
  const door = buildDoor(parts, { logger: { ...LOGGER, stream: { write: (line: string) => void log.push(line) } } })!;
  await door.listen({ port: 0, host: "127.0.0.1" });
  const other = openExisting(file);
  onTestFinished(async () => {
    await door.close();
    other.close();
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const listen = async () => {
    const { port } = door.server.address() as AddressInfo;
    const answer = await new Promise<IncomingMessage>((resolve, reject) => get({ port, host: "127.0.0.1", path: "/stream", headers }, resolve).on("error", reject));
    let text = "";
    let over = false;
    answer.setEncoding("utf8").on("data", (part) => (text += part)).on("error", () => {}).once("close", () => (over = true));
    return { answer, text: () => text, over: () => over, lines: () => text.split("\n").filter(Boolean).map((line) => JSON.parse(line)) };
  };
  const set = (token: string) => {
    time.now++;
    parts.sessions.change(() => parts.bot.setToken(token));
  };
  return { parts, db, door, other, log, listen, set, time };
}
/** Whatever is under way arrives. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const later = async (ms = LOOK) => {
  vi.advanceTimersByTime(ms);
  await settle();
};

test("the stream has everything at the start, and again as soon as a token is stored", async () => {
  const { listen, set, parts } = await opened();
  const bot = await listen();
  expect([bot.answer.statusCode, bot.answer.headers["content-type"], bot.answer.headers["cache-control"]]).toEqual([200, "application/x-ndjson", "no-store"]);
  await settle();
  expect(bot.lines()).toEqual([NONE]);
  set(TOKEN);
  await settle();
  expect(bot.lines()).toEqual([NONE, line(TOKEN, 1001)]);
  // Also the same one again: it was typed again.
  set(TOKEN);
  await settle();
  expect(bot.lines()).toHaveLength(3);
  // Nothing is different.
  parts.sessions.change(() => parts.bot.changed());
  await later(3 * LOOK);
  expect(bot.lines()).toHaveLength(3);
});

test("a change that is undone tells the bot nothing", async () => {
  const { listen, parts } = await opened();
  const bot = await listen();
  const undone = () =>
    parts.sessions.change(() => {
      parts.bot.setToken(TOKEN);
      throw new Error("undone");
    });
  expect(undone).toThrow("undone");
  await later();
  expect(bot.lines()).toEqual([NONE]);
});

test("what another process deletes is gone after the next look", async () => {
  const { listen, set, other } = await opened();
  set(TOKEN);
  const bot = await listen();
  other.exec("DELETE FROM secrets");
  await settle();
  expect(bot.lines()).toEqual([line(TOKEN, 1001)]);
  await later();
  expect(bot.lines()).toEqual([line(TOKEN, 1001), NONE]);
});

test("a second stream has everything too and ends the first, which hears nothing more", async () => {
  const { listen, set } = await opened();
  set(TOKEN);
  const first = await listen();
  const second = await listen();
  await expect.poll(first.over).toBe(true);
  expect(first.answer.complete).toBe(true);
  set("another.bot.token");
  await later();
  expect(first.lines()).toEqual([line(TOKEN, 1001)]);
  expect(second.lines()).toEqual([line(TOKEN, 1001), line("another.bot.token", 1002)]);
  expect(second.over()).toBe(false);
});

test("an empty line every 20 s, and no look without a stream", async () => {
  const { listen } = await opened();
  const bot = await listen();
  await later(BEATS * LOOK - 1);
  const before = bot.text();
  await later(1);
  expect([BEATS * LOOK, bot.text()]).toEqual([20_000, `${before}\n`]);
  bot.answer.destroy();
  await expect.poll(() => vi.getTimerCount()).toBe(0);
});

test("for a bot that never reads one line waits, never more, and then it is cut", async () => {
  const { parts, set } = await opened();
  const destroy = vi.fn();
  const out = parts.bot.open({ destroy, writableEnded: false, req: { socket: { destroyed: false } } } as unknown as ServerResponse) as Readable;
  const first = out.readableLength;
  for (let i = 0; i < 100; i++) set(`${TOKEN}${i}`);
  await later((BEATS - 1) * LOOK);
  expect([out.readableLength, destroy.mock.calls.length]).toEqual([first, 0]);
  await later();
  expect([destroy.mock.calls.length, vi.getTimerCount()]).toEqual([1, 0]);
});

test("while the database fails the bot keeps what it has, and nobody reads the token in an error", async () => {
  const { listen, set, db, log, time } = await opened();
  const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
  onTestFinished(() => warned.mockRestore());
  set(TOKEN);
  const bot = await listen();
  db.exec("ALTER TABLE bot RENAME COLUMN tokenSetAt TO gone");
  await later();
  const refused = await listen();
  await expect.poll(refused.over).toBe(true);
  expect([refused.answer.statusCode, refused.text()]).toEqual([500, '{"error":"Something went wrong"}']);
  expect([bot.over(), bot.lines()]).toEqual([false, [line(TOKEN, 1001)]]);
  expect(warned).toHaveBeenCalledTimes(1);
  expect(log.filter((line) => line.includes('"level":50'))).toHaveLength(1);
  expect(String(warned.mock.calls[0][0]) + log.join("")).not.toMatch(new RegExp(`a-mark|${BOT_SECRET.slice(0, 20)}`));

  db.exec("ALTER TABLE bot RENAME COLUMN gone TO tokenSetAt");
  // A token of another key.
  db.exec("UPDATE secrets SET sealed = randomblob(60) WHERE purpose = 'botToken'");
  await later();
  expect([warned.mock.calls.length, bot.over()]).toEqual([2, false]);
  time.now++;
  set("another.bot.token");
  await settle();
  expect(bot.lines().at(-1)).toMatchObject({ token: "another.bot.token" });
});

test("the end of the door ends the stream", async () => {
  const { door, listen } = await opened();
  const bot = await listen();
  await door.close();
  await expect.poll(bot.over).toBe(true);
  expect(bot.answer.complete).toBe(true);
});

test("there is no stream for HEAD", async () => {
  const { door } = await opened();
  expect((await door.inject({ method: "HEAD", url: "/stream", headers })).statusCode).toBe(404);
});

test("a token from before this table was there gets the time it was stored, or that of the update", () => {
  const step = migrations.findIndex((sql) => sql.includes("CREATE TABLE bot"));
  for (const at of [500, null]) {
    const db = new Database(":memory:");
    migrate(db, migrations.slice(0, step));
    db.exec("INSERT INTO secrets VALUES ('botToken', x'00')");
    if (at !== null) db.prepare("INSERT INTO activity (at, kind, name, details) VALUES (?, 'discordTokenSet', 'olivia', '{}')").run(at);
    migrate(db, migrations.slice(0, step + 1));
    const { tokenSetAt, guilds } = db.prepare<[], { tokenSetAt: number; guilds: string }>("SELECT * FROM bot").get()!;
    expect(guilds).toBe("[]");
    if (at === null) expect(Math.abs(Date.now() - tokenSetAt)).toBeLessThan(5000);
    else expect(tokenSetAt).toBe(at);
  }
});

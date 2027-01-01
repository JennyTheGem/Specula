import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, test, vi } from "vitest";
import type { BotReport, OwnReport, Wanted } from "../../shared/bot.ts";
import { connectBackend } from "./backend.ts";

const TOKEN = "made-up-mark.of-the.bot-token";
const SECRET = Buffer.alloc(32, "door").toString("base64");
const all = (tokenSetAt: number | null): Wanted => ({ token: tokenSetAt === null ? null : TOKEN, tokenSetAt, channels: [], remove: [], own: [] });
const line = (tokenSetAt: number | null) => `${JSON.stringify(all(tokenSetAt))}\n`;
const starting = (tokenSetAt: number): BotReport => ({ tokenSetAt, state: "starting" });
type Answer = (response: ServerResponse, request: IncomingMessage) => void;

/** A made up backend. second is how long one takes for the bot, in ms. */
async function backend({ second = 10, stream = (response) => void response.write(line(1)), state = (response) => void response.writeHead(204).end() }: { second?: number; stream?: Answer; state?: Answer } = {}) {
  const it = { stream, state, opened: [] as number[], streams: [] as ServerResponse[], bodies: [] as string[], urls: [] as (string | undefined)[], wrong: 0, wanted: [] as Wanted[] };
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${SECRET}`) it.wrong++;
    if (request.url === "/stream") {
      it.opened.push(performance.now());
      it.streams.push(response);
      return it.stream(response, request);
    }
    let body = "";
    for await (const part of request) body += part;
    it.bodies.push(body);
    it.urls.push(request.url);
    it.state(response, request);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const log: string[] = [];
  for (const name of ["log", "error"] as const) vi.spyOn(console, name).mockImplementation((...all) => void log.push(all.join(" ")));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bot = connectBackend({ secret: SECRET, url }, (wanted) => it.wanted.push(wanted), second);
  onTestFinished(() => {
    bot.close();
    server.closeAllConnections();
    server.close();
  });
  return Object.assign(it, { bot, logged: () => log, told: () => it.bodies.map((body) => JSON.parse(body)) });
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A stream that does not end by itself. */
const alive: Answer = (response) => {
  response.write(line(1));
  const beat = setInterval(() => response.write("\n"), 50);
  response.on("close", () => clearInterval(beat));
};

test("lines come in pieces or several at once, empty ones are only a sign of life", async () => {
  const { wanted, streams, wrong, logged } = await backend({
    async stream(response) {
      const text = `${line(null)}\n\n${line(1)}${line(2)}`;
      for (const part of [text.slice(0, 9), text.slice(9, 40), text.slice(40)]) {
        response.write(part);
        await wait(20);
      }
    },
  });
  await expect.poll(() => wanted).toEqual([null, 1, 2].map(all));
  expect([streams.length, wrong, logged()]).toEqual([1, 0, ["Connected to the backend."]]);
});

test("it waits longer each time, and starts from the beginning after a stream of 30 seconds", async () => {
  const second = 25;
  const it = await backend({ second, stream: (response) => void response.writeHead(500).end() });
  await expect.poll(() => it.opened.length, { timeout: 5000 }).toBe(8);
  const gaps = () => it.opened.slice(1).map((at, n) => Math.round((at - it.opened[n]) / second));
  // 30 at most.
  for (const [n, least] of [1, 2, 4, 8, 16, 30, 30].entries()) expect([n, gaps()[n] >= least && gaps()[n] < least + 6]).toEqual([n, true]);
  // Two bots with one secret end each other's stream at once.
  it.stream = (response) => void response.end(line(1));
  await expect.poll(() => it.opened.length, { timeout: 5000 }).toBe(10);
  expect(gaps()[8]).toBeGreaterThanOrEqual(30);
  it.stream = (response) => {
    response.write(line(1));
    setTimeout(() => response.end(), 32 * second);
  };
  await expect.poll(() => it.opened.length, { timeout: 5000 }).toBe(12);
  expect(gaps()[10]).toBeLessThan(40);
  expect(it.logged().slice(0, 3)).toEqual(["The backend cannot be reached, the bot goes on trying (Error, status 500).", "Connected to the backend.", "The backend ended the connection, the bot goes on trying."]);
});

test("with another secret it says so once and asks every 30 seconds", async () => {
  const it = await backend({ stream: (response) => void response.writeHead(401).end() });
  await expect.poll(() => it.opened.length, { timeout: 5000 }).toBe(4);
  for (const n of [1, 2, 3]) expect(it.opened[n] - it.opened[n - 1]).toBeGreaterThan(280);
  expect(it.logged()).toEqual(["BOT_SECRET is another one than the backend has: the bot needs the same one."]);
});

test("a stream without a sign of life is over after 45 seconds, an empty line keeps it", async () => {
  const it = await backend();
  const beat = setInterval(() => it.streams[0]?.write("\n"), 100);
  onTestFinished(() => clearInterval(beat));
  await wait(900);
  expect(it.opened).toHaveLength(1);
  clearInterval(beat);
  await expect.poll(() => it.opened.length).toBe(2);
});

test.each([
  ["no JSON", `{"token":"${TOKEN}"\n`],
  ["a token without a time", `${JSON.stringify({ ...all(1), tokenSetAt: undefined })}\n`],
  ["a token as a number", `${JSON.stringify({ ...all(1), token: 5 })}\n`],
  ["a time without a token", `${JSON.stringify({ ...all(1), token: null })}\n`],
  ["no list of channels", `${JSON.stringify({ ...all(1), channels: undefined })}\n`],
  ["null", "null\n"],
  ["a line without an end", "x".repeat(1024 * 1024 + 1)],
])("%s ends the stream, changes nothing and is not in the log", async (_, text) => {
  const it = await backend({ second: 100, stream: (response) => void response.write(text) });
  await expect.poll(() => it.opened.length).toBeGreaterThan(1);
  expect(it.wanted).toEqual([]);
  expect(it.logged().join()).not.toMatch(/made-up-mark|xxx/);
});

test("it goes nowhere else, also when the answer sends it there", async () => {
  const it = await backend({ stream: (response) => void response.writeHead(307, { location: "/elsewhere" }).end() });
  await expect.poll(() => it.opened.length).toBeGreaterThan(1);
  expect(it.logged()).toEqual(["The backend cannot be reached, the bot goes on trying (TypeError)."]);
  expect(it.bodies).toEqual([]);
});

test("a report goes nowhere else either, and one without an answer is tried again after 30 seconds", async () => {
  const at: number[] = [];
  const it = await backend({
    stream: alive,
    state(response) {
      at.push(performance.now());
      if (at.length === 1) response.writeHead(307, { location: "/elsewhere" }).end();
      // The second one gets none.
      if (at.length === 3) response.writeHead(204).end();
    },
  });
  it.bot.tell(starting(1));
  await expect.poll(() => at.length, { timeout: 5000 }).toBe(3);
  expect([new Set(it.urls), it.wrong]).toEqual([new Set(["/state"]), 0]);
  expect(at[2] - at[1]).toBeGreaterThan(300);
  expect(at[2] - at[1]).toBeLessThan(900);
  expect(it.logged()).toEqual(["Connected to the backend.", "The backend did not take what the bot told, it tries again (TypeError)."]);
});

test("it tells the newest state, never two at once, and again after each opening", async () => {
  const held: ServerResponse[] = [];
  const it = await backend({ second: 100, state: (response) => void held.push(response) });
  for (const n of [1, 2, 3]) it.bot.tell(starting(n));
  await expect.poll(() => held.length).toBe(1);
  expect(it.told()).toEqual([starting(3)]);
  for (const n of [4, 5]) it.bot.tell(starting(n));
  await wait(50);
  expect(held).toHaveLength(1);
  held[0].writeHead(204).end();
  await expect.poll(() => it.told()).toEqual([starting(3), starting(5)]);
  // One that is under way when a new stream opens counted for the old one.
  it.streams[0].end();
  await expect.poll(() => it.opened.length).toBe(2);
  await expect.poll(() => it.wanted.length).toBe(2);
  held[1].writeHead(204).end();
  await expect.poll(() => it.told()).toEqual([starting(3), starting(5), starting(5)]);
  held[2].writeHead(204).end();
  // The same again is nothing new.
  it.bot.tell(starting(5));
  await wait(50);
  expect(it.bodies).toHaveLength(3);
  // But a new stream has heard nothing.
  it.streams[1].end();
  await expect.poll(() => it.bodies.length).toBe(4);
  held[3].writeHead(204).end();
  it.bot.tell(null);
  it.streams[2].end();
  await expect.poll(() => it.wanted.length).toBe(4);
  await wait(50);
  expect(it.bodies).toHaveLength(4);
});

test("it tells nothing without a stream", async () => {
  const it = await backend({ stream: (response) => void response.writeHead(500).end() });
  it.bot.tell(starting(1));
  await wait(100);
  expect(it.bodies).toEqual([]);
});

test("after waitFor it tries again, after another failure with growing waits, a refused one or one about an older token never", async () => {
  const at: number[] = [];
  const answers = [[429, { waitFor: 200 }], [500, {}], [500, {}], [500, {}], [204, ""]] as [number, object][];
  const it = await backend({
    second: 20,
    stream: alive,
    state(response) {
      at.push(performance.now());
      const [status, body] = answers.shift() ?? [400, { error: "invalid" }];
      response.writeHead(status, { "content-type": "application/json" }).end(status === 204 ? undefined : JSON.stringify(body));
    },
  });
  it.bot.tell(starting(1));
  await expect.poll(() => at.length).toBe(5);
  const gaps = at.slice(1).map((time, n) => time - at[n]);
  for (const [n, least] of [200, 20, 40, 80].entries()) expect(gaps[n]).toBeGreaterThanOrEqual(least - 2);
  it.bot.tell(starting(2));
  await expect.poll(() => at.length).toBe(6);
  await wait(100);
  expect(at).toHaveLength(6);
  // Another one is tried.
  answers.push([413, { error: "invalid" }], [409, { error: "oldToken" }]);
  for (const n of [7, 8]) {
    it.bot.tell(starting(n));
    await expect.poll(() => at.length).toBe(n);
    await wait(100);
    expect(at).toHaveLength(n);
  }
  expect(it.logged().slice(1)).toEqual(["The backend did not take what the bot told, it tries again (Error, status 500).", ...[400, 413].map((status) => `The backend refused what the bot told about its Discord servers (Error, status ${status}).`)]);
});

test("a channel is told until the backend answers, and nobody knows when the stream ends before", async () => {
  const answers = [500, 204, 400, 409];
  const it = await backend({ second: 20, stream: alive, state: (response) => void response.writeHead(answers.shift() ?? 500).end() });
  await expect.poll(() => it.wanted.length).toBe(1);
  const report: OwnReport = { tokenSetAt: 1, id: "1".repeat(18), place: null };
  expect([await it.bot.keep(report), await it.bot.keep(report), await it.bot.keep(report)]).toEqual(["kept", "refused", "refused"]);
  expect([it.told(), new Set(it.urls)]).toEqual([Array(4).fill(report), new Set(["/channels"])]);
  const last = it.bot.keep(report);
  await expect.poll(() => it.bodies.length).toBeGreaterThan(4);
  it.stream = (response) => void response.writeHead(500).end();
  it.streams[0].end();
  expect(await last).toBe("lost");
  expect(it.logged().filter((line) => line.startsWith("The backend did not take"))).toHaveLength(2);
});

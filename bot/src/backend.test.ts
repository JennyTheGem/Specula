import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, test, vi } from "vitest";
import type { BotReport, OwnReport, Wanted } from "../../shared/bot.ts";
import { settle, tick, until } from "../../shared/testTime.ts";
import { connectBackend, type Backend } from "./backend.ts";
import { gc, stopTime } from "./testTime.ts";

const TOKEN = "made-up-mark.of-the.bot-token";
const SECRET = Buffer.alloc(32, "door").toString("base64");
const all = (tokenSetAt: number | null): Wanted => ({ token: tokenSetAt === null ? null : TOKEN, tokenSetAt, channels: [], remove: [], own: [], whitelist: [], states: [], messages: [] });
const line = (tokenSetAt: number | null) => `${JSON.stringify(all(tokenSetAt))}\n`;
const starting = (tokenSetAt: number): BotReport => ({ tokenSetAt, state: "starting" });
type Answer = (response: ServerResponse, request: IncomingMessage) => void;

/** A made up backend. The time of the bot stands still until a test moves it. */
async function backend({ stream = (response) => void response.write(line(1)), state = (response) => void response.writeHead(204).end() }: { stream?: Answer; state?: Answer } = {}) {
  const time = stopTime();
  const it = { stream, state, streams: [] as ServerResponse[], bodies: [] as string[], urls: [] as (string | undefined)[], wrong: 0, wanted: [] as Wanted[], firsts: [] as boolean[], heard: 0 };
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${SECRET}`) it.wrong++;
    if (request.url === "/stream") {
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
  // Counts what reaches the bot, an empty line shows nowhere else.
  const { fetch } = globalThis;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (...asked) => {
    const answer = await fetch(...asked);
    const count = new TransformStream<Uint8Array, Uint8Array>({ transform: (part, to) => ((it.heard += part.length), to.enqueue(part)) });
    return answer.body ? new Response(answer.body.pipeThrough(count), answer) : answer;
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bot = connectBackend({ secret: SECRET, url }, (wanted, opened) => void (it.wanted.push(wanted), it.firsts.push(opened)));
  onTestFinished(() => {
    bot.close();
    server.closeAllConnections();
    server.close();
  });
  /** Writes into the newest stream and waits until the bot has it. */
  const write = async (text: string) => {
    const before = it.heard;
    it.streams.at(-1)!.write(text);
    await until(() => it.heard === before + text.length);
    await tick();
  };
  const opened = () => it.streams.length;
  /** The pauses in seconds, each with a new stream at its end and none before. */
  const opensAfter = async (...pauses: number[]) => {
    for (const seconds of pauses) await time.pause(seconds * 1000, opened);
  };
  return Object.assign(it, time, { bot, write, opened, opensAfter, logged: () => log, told: () => it.bodies.map((body) => JSON.parse(body)) });
}

test("lines come in pieces or several at once, empty ones are only a sign of life", async () => {
  const it = await backend({ stream: (response) => response.flushHeaders() });
  await until(it.opened);
  const text = `${line(null)}\n\n${line(1)}${line(2)}`;
  for (const part of [text.slice(0, 9), text.slice(9, 40), text.slice(40)]) await it.write(part);
  expect([it.wanted, it.firsts]).toEqual([[null, 1, 2].map(all), [true, false, false]]);
  expect([it.opened(), it.wrong, it.logged()]).toEqual([1, 0, ["Connected to the backend."]]);
});

test("it waits longer each time, and starts from the beginning after a stream of 30 seconds", async () => {
  const it = await backend({ stream: (response) => void response.writeHead(500).end() });
  // 30 at most.
  await it.opensAfter(1, 2, 4, 8, 16, 30, 30);
  // Two bots with one secret end each other's stream at once.
  it.stream = (response) => void response.end(line(1));
  await it.opensAfter(30, 30);
  it.stream = (response) => void response.write(line(1));
  await it.opensAfter(30);
  await until(() => it.wanted.length === 3);
  expect(it.firsts).toEqual([true, true, true]);
  await it.pass(32_000);
  it.streams.at(-1)!.end();
  await it.opensAfter(1);
  expect([it.opened(), it.wrong]).toEqual([12, 0]);
  expect(it.logged().slice(0, 3)).toEqual(["The backend cannot be reached, the bot goes on trying (Error, status 500).", "Connected to the backend.", "The backend ended the connection, the bot goes on trying."]);
});

test("with another secret it says so once and asks every 30 seconds", async () => {
  const it = await backend({ stream: (response) => void response.writeHead(401).end() });
  await it.opensAfter(30, 30, 30);
  expect(it.logged()).toEqual(["BOT_SECRET is another one than the backend has: the bot needs the same one."]);
});

test("a stream without a sign of life is over after 45 seconds, an empty line keeps it", async () => {
  const it = await backend();
  await until(() => it.wanted.length);
  for (let n = 0; n < 3; n++) {
    await it.pass(44_999);
    await it.write("\n");
    gc();
  }
  await it.pass(44_999);
  expect([it.opened(), it.logged().length]).toEqual([1, 1]);
  await it.pass(1);
  await it.opensAfter(1);
});

test.each([
  ["no JSON", `{"token":"${TOKEN}"\n`],
  ["a token without a time", `${JSON.stringify({ ...all(1), tokenSetAt: undefined })}\n`],
  ["a token as a number", `${JSON.stringify({ ...all(1), token: 5 })}\n`],
  ["a time without a token", `${JSON.stringify({ ...all(1), token: null })}\n`],
  ["no list of channels", `${JSON.stringify({ ...all(1), channels: undefined })}\n`],
  ["no list of states", `${JSON.stringify({ ...all(1), states: undefined })}\n`],
  ["null", "null\n"],
  ["a line without an end", "x".repeat(1024 * 1024 + 1)],
])("%s ends the stream, changes nothing and is not in the log", async (_, text) => {
  const it = await backend({ stream: (response) => void response.write(text) });
  await it.opensAfter(1);
  expect(it.wanted).toEqual([]);
  expect(it.logged().join()).not.toMatch(/made-up-mark|xxx/);
});

test("it goes nowhere else, also when the answer sends it there", async () => {
  const it = await backend({ stream: (response) => void response.writeHead(307, { location: "/elsewhere" }).end() });
  await it.opensAfter(1);
  expect(it.logged()).toEqual(["The backend cannot be reached, the bot goes on trying (TypeError)."]);
  expect(it.bodies).toEqual([]);
});

test("a report goes nowhere else either, and one without an answer is tried again after 30 seconds", async () => {
  const it = await backend({
    state(response) {
      if (it.bodies.length === 1) response.writeHead(307, { location: "/elsewhere" }).end();
      // The second one gets none.
      if (it.bodies.length === 3) response.writeHead(204).end();
    },
  });
  const reports = () => it.bodies.length;
  it.bot.tell(starting(1));
  await it.pause(1000, reports);
  await it.pass(29_000);
  expect(reports()).toBe(2);
  await it.pass(1000);
  await it.pause(2000, reports);
  await it.pass(1000);
  expect([it.bodies.length, new Set(it.urls), it.wrong]).toEqual([3, new Set(["/state"]), 0]);
  expect(it.logged()).toEqual(["Connected to the backend.", "The backend did not take what the bot told, it tries again (TypeError)."]);
});

test.each<[string, (bot: Backend) => unknown]>([
  ["a report", (bot) => bot.tell(starting(1))],
  ["what it tells of a channel", (bot) => bot.keep({ tokenSetAt: 1, id: "1".repeat(18), place: null })],
])("%s whose answer stops in the middle is tried again after 30 seconds", async (_, tell) => {
  const it = await backend({
    state(response) {
      if (it.bodies.length === 1) response.writeHead(429, { "content-type": "application/json" }).write("{");
      else response.writeHead(204).end();
    },
  });
  await until(() => it.wanted.length);
  void tell(it.bot);
  await until(() => it.heard === line(1).length + 1);
  gc();
  await it.pass(30_000);
  await it.pause(1000, () => it.bodies.length);
});

test("it tells the newest state, never two at once, and again after each opening", async () => {
  const held: ServerResponse[] = [];
  const it = await backend({ state: (response) => void held.push(response) });
  for (const n of [1, 2, 3]) it.bot.tell(starting(n));
  await until(() => held.length);
  expect(it.told()).toEqual([starting(3)]);
  for (const n of [4, 5]) it.bot.tell(starting(n));
  await settle();
  expect(held).toHaveLength(1);
  held[0].writeHead(204).end();
  await it.becomes(it.told, [starting(3), starting(5)]);
  // One that is under way when a new stream opens counted for the old one.
  it.streams[0].end();
  await it.opensAfter(1);
  await until(() => it.wanted.length === 2);
  held[1].writeHead(204).end();
  await it.becomes(it.told, [starting(3), starting(5), starting(5)]);
  held[2].writeHead(204).end();
  // The same again is nothing new.
  it.bot.tell(starting(5));
  await settle();
  expect(it.bodies).toHaveLength(3);
  // But a new stream has heard nothing.
  it.streams[1].end();
  await it.opensAfter(2);
  await until(() => it.bodies.length === 4);
  held[3].writeHead(204).end();
  it.bot.tell(null);
  it.streams[2].end();
  await it.opensAfter(4);
  await until(() => it.wanted.length === 4);
  await settle();
  expect(it.bodies).toHaveLength(4);
});

test("it tells nothing without a stream", async () => {
  const it = await backend({ stream: (response) => void response.writeHead(500).end() });
  it.bot.tell(starting(1));
  await it.opensAfter(1, 2, 4);
  expect(it.bodies).toEqual([]);
});

test("after waitFor it tries again, after another failure with growing waits, a refused one or one about an older token never", async () => {
  const answers = [[429, { waitFor: 10_000 }], [500, {}], [500, {}], [500, {}], [204, ""]] as [number, object][];
  const it = await backend({
    state(response) {
      const [status, body] = answers.shift() ?? [400, { error: "invalid" }];
      response.writeHead(status, { "content-type": "application/json" }).end(status === 204 ? undefined : JSON.stringify(body));
    },
  });
  const reports = () => it.bodies.length;
  it.bot.tell(starting(1));
  for (const seconds of [10, 1, 2, 4]) await it.pause(seconds * 1000, reports);
  expect(reports()).toBe(5);
  it.bot.tell(starting(2));
  // Another one is tried.
  for (const n of [6, 7, 8]) {
    if (n === 7) answers.push([413, { error: "invalid" }], [409, { error: "oldToken" }]);
    if (n > 6) it.bot.tell(starting(n));
    await until(() => reports() === n);
    await settle();
    await it.write("\n");
    await it.pass(5000);
    expect(reports()).toBe(n);
  }
  expect(it.logged().slice(1)).toEqual(["The backend did not take what the bot told, it tries again (Error, status 500).", ...[400, 413].map((status) => `The backend refused what the bot told about its Discord servers (Error, status ${status}).`)]);
});

test("a channel is told until the backend answers, and nobody knows when the stream ends before", async () => {
  const answers = [500, 204, 400, 409];
  const it = await backend({ state: (response) => void response.writeHead(answers.shift() ?? 500).end() });
  await until(() => it.wanted.length);
  const report: OwnReport = { tokenSetAt: 1, id: "1".repeat(18), place: null };
  const first = it.bot.keep(report);
  await it.pause(1000, () => it.bodies.length);
  expect([await first, await it.bot.keep(report), await it.bot.keep(report)]).toEqual(["kept", "refused", "refused"]);
  expect([it.told(), new Set(it.urls)]).toEqual([Array(4).fill(report), new Set(["/channels"])]);
  const last = it.bot.keep(report);
  const tries = () => it.bodies.length - 4;
  for (const seconds of [1, 2]) await it.pause(seconds * 1000, tries);
  it.stream = (response) => void response.writeHead(500).end();
  it.streams[0].end();
  await until(() => it.logged().includes("The backend ended the connection, the bot goes on trying."));
  await it.pass(4000);
  expect(await last).toBe("lost");
  expect(it.logged().filter((line) => line.startsWith("The backend did not take"))).toHaveLength(2);
});

test("a message that went out is told the same way, and whether the stream is open can be asked", async () => {
  const answers = [500, 204];
  const it = await backend({ state: (response) => void response.writeHead(answers.shift() ?? 500).end() });
  expect([it.bot.isOpen(), await it.bot.told(7), it.urls]).toEqual([false, "lost", []]);
  await until(() => it.wanted.length);
  const first = it.bot.told(7);
  await it.pause(1000, () => it.bodies.length);
  expect([it.bot.isOpen(), await first, it.told(), it.urls]).toEqual([true, "kept", [{ id: 7 }, { id: 7 }], ["/told", "/told"]]);
  expect(it.logged().at(-1)).toBe("The backend did not take what the bot told about a message, it tries again (Error, status 500).");
  it.stream = () => {};
  it.streams[0].end();
  await until(() => !it.bot.isOpen());
});

const WISH = { guild: "1".repeat(18), server: "survival", discordId: "2".repeat(18), discordName: "a-mark-of-a-person" };
const LINK = { address: "https://specula.example.org/join/a-mark", server: "Survival", until: 1_800_000_000_000 };
const says = (status: number, said: unknown): Answer => (response) => void response.writeHead(status, { "content-type": "application/json" }).end(typeof said === "string" ? said : JSON.stringify(said));

test("a wish for a link goes to the backend once, with its answer or why there is none", async () => {
  const it = await backend({ state: says(200, LINK) });
  expect(await it.bot.link(WISH)).toEqual(LINK);
  expect([it.urls, it.told(), it.wrong]).toEqual([["/link"], [WISH], 0]);
  for (const error of ["notTied", "whitelistOff", "noPublicUrl", "shutOut", "requestsFull"]) {
    it.state = says(409, { error });
    expect(await it.bot.link(WISH)).toEqual({ error });
  }
  for (const error of ["declined", "noNamesLeft"]) {
    it.state = says(429, { error, waitFor: 5000 });
    expect(await it.bot.link(WISH)).toEqual({ error, waitFor: 5000 });
  }
  expect(it.logged()).toEqual(["Connected to the backend."]);
});

test.each<[string, number, unknown]>([
  ["a code it does not know", 400, { error: "a-mark" }],
  ["a broken answer", 200, '{"address":"a-mark'],
  ["nothing in it", 200, null],
  ["an address that is none", 200, { ...LINK, address: "javascript:a-mark" }],
  ["an address with more behind it", 200, { ...LINK, address: `${LINK.address}> @everyone` }],
  ["no end", 200, { ...LINK, until: "soon" }],
  ["a limit without an end", 429, { error: "noNamesLeft" }],
  ["a wait without an end", 429, { error: "declined" }],
  ["a wait that is no number", 429, { error: "declined", waitFor: "soon" }],
  ["another secret", 401, { error: "signedOut" }],
])("no link when the backend says %s, and the log says it once without a word of it", async (_, status, said) => {
  const it = await backend({ state: says(status, said) });
  expect([await it.bot.link(WISH), await it.bot.link(WISH)]).toEqual([null, null]);
  expect(it.logged().filter((line) => line.startsWith("The backend gave no link for /whitelist ("))).toHaveLength(1);
  expect(it.logged().join()).not.toMatch(/a-mark|2222/);
});

test.each<[string, Answer]>([
  ["does not answer", () => {}],
  ["stops in the middle of it", (response) => void response.writeHead(200, { "content-type": "application/json" }).write("{")],
])("a person waits 10 seconds for a link when the backend %s", async (_, state) => {
  const it = await backend({ state });
  let got: unknown = "nothing";
  void it.bot.link(WISH).then((link) => (got = link));
  await until(() => it.bodies.length);
  await it.pass(9_900);
  expect(got).toBe("nothing");
  await it.pass(200);
  await until(() => got === null);
});

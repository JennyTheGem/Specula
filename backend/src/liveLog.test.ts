import { get, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough, type Readable } from "node:stream";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { LogLine, ServerEvent } from "../../shared/server.ts";
import type { DockerHelper } from "./dockerHelper.ts";
import { FIRST_LOG, LOOK, MAX_WAITING_FOR_LOG } from "./live.ts";
import { countOf, leftOut, TICK } from "./serverLog.ts";
import { browser, filledApp } from "./testAccounts.ts";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));
afterEach(() => void vi.useRealTimers());
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

/** The filled app, and servers whose log a test writes. */
async function filled() {
  const all = await filledApp();
  onTestFinished(() => all.app.close());
  const page = async (name: string) => {
    const one = browser(all.app);
    await one.signIn(name);
    return one;
  };
  const follow = async (id: string) => {
    const stream = new PassThrough();
    const helper = { state: async () => ({ running: true }), logs: async () => stream } as unknown as Pick<DockerHelper, "logs" | "state">;
    all.parts.logs.follow(helper, id, 0);
    await settle();
    return async (...texts: string[]) => {
      stream.write(texts.map((text) => `2027-01-01T12:00:00.000000000Z ${text}\n`).join(""));
      await settle();
    };
  };
  return { ...all, page, follow };
}
const messages = (events: ServerEvent[]) => events.flatMap((event) => (event.type === "log" ? event.lines.map(({ message }) => `${event.serverId} ${message}`) : []));

test("a page that opens gets all states, then the end of each log, then ready, and after that only what is new", async () => {
  const { page, follow } = await filled();
  const [survival, creative] = [await follow("survival"), await follow("creative")];
  await survival(...Array.from({ length: 1000 }, (_, i) => `${i} ${"x".repeat(200)}`));
  await creative("one");
  vi.advanceTimersByTime(TICK * 10);
  await creative("two");
  const { heard } = await (await page("adam")).listen();
  const events = heard();
  expect(events.map(({ type }) => type)).toEqual(["server", "server", "log", "log", "owner", "skins", "password", "minecraftName", "ready"]);
  const [first, second] = events.filter((event) => event.type === "log");
  const size = Buffer.byteLength(JSON.stringify(first.lines));
  expect([size <= FIRST_LOG.each, size > FIRST_LOG.each - 1000, first.lines.at(-1)!.message.slice(0, 4)]).toEqual([true, true, "999 "]);
  expect(messages([second])).toEqual(["creative one", "creative two"]);
  await creative("three");
  vi.advanceTimersByTime(TICK);
  await settle();
  expect(messages(heard()).filter((line) => line.startsWith("creative"))).toEqual(["creative one", "creative two", "creative three"]);
});

test("the log of a server is only for who manages it, at the start and later", async () => {
  const { page, follow, parts, ids } = await filled();
  const [survival, creative] = [await follow("survival"), await follow("creative")];
  parts.db.prepare("UPDATE roles SET role = 'admin' WHERE account = ?").run(ids.mira);
  await survival("before");
  await creative("before");
  const open = await Promise.all(["olivia", "mira", "jonas"].map(async (name) => (await page(name)).listen()));
  await survival("after");
  await creative("after");
  vi.advanceTimersByTime(TICK);
  await settle();
  const all = ["survival before", "creative before", "survival after", "creative after"];
  expect(open.map(({ heard }) => messages(heard()))).toEqual([all, all.filter((line) => line.startsWith("survival")), []]);
  // A right that is taken counts for the next line.
  parts.db.prepare("UPDATE roles SET role = 'moderator' WHERE account = ?").run(ids.mira);
  await survival("too late");
  vi.advanceTimersByTime(TICK * 4);
  await settle();
  expect(messages(open[1].heard()).at(-1)).toBe("survival after");
});

test("many servers with long logs do not cut off a page that opens", async () => {
  const { page, follow, fill } = await filled();
  for (let i = 0; i < 40; i++) {
    fill.server(`s${i}`);
    await (await follow(`s${i}`))(...Array.from({ length: 300 }, () => "x".repeat(300)));
  }
  const { heard, text } = await (await page("adam")).listen();
  expect(heard().filter(({ type }) => type === "log")).toHaveLength(40);
  expect(text().length).toBeLessThan(FIRST_LOG.all + 100_000);
}, 20_000);

test("a page that reads too slowly loses lines of the log, never a state, and is told how many", async () => {
  const { app, page, parts } = await filled();
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as AddressInfo;
  const cookie = [...(await page("adam")).cookies].map((pair) => pair.join("=")).join("; ");
  const answer = await new Promise<IncomingMessage>((resolve, reject) => get({ port, host: "127.0.0.1", path: "/api/events", headers: { cookie } }, resolve).on("error", reject));
  const line = (message: string): LogLine => ({ level: "info", message, source: "", time: "" });
  const sent = 400;
  // More than the system itself takes for it, and more than 1 MB over all.
  for (let i = 0; i < sent; i++) {
    parts.live.send({ type: "log", serverId: "survival", lines: [line(`${i} ${"x".repeat(40_000)}`), line("y")] });
    if (i % 20 === 0) await settle(5);
    if (i % 100 === 50) parts.live.send({ type: "settings", serverId: `state${i}` });
  }
  parts.live.send({ type: "log", serverId: "survival", lines: [leftOut(1000)] });
  let text = "";
  answer.setEncoding("utf8").on("data", (part: string) => (text += part));
  const heard = () => text.split("\n\n").filter((part) => part.startsWith("data: ")).map((part): ServerEvent => JSON.parse(part.slice(6)));
  await expect.poll(() => heard().filter(({ type }) => type === "settings").length).toBe(4);
  // No new line comes, so the next look tells it.
  await vi.waitFor(async () => {
    vi.advanceTimersByTime(LOOK);
    await settle();
    expect(messages(heard()).at(-1)).toContain("left out here");
  });
  const got = messages(heard()).filter((one) => !one.includes("left out")).length;
  expect(got).toBeLessThan(2 * sent);
  const missing = messages(heard()).flatMap((one) => (one.includes("left out") ? [Number(one.split(" ")[1].replace(",", ""))] : []));
  expect(missing.reduce((sum, count) => sum + count, 0)).toBe(2 * sent - got + 1000);
  expect(answer.destroyed).toBe(false);
  parts.live.send({ type: "log", serverId: "survival", lines: [line("new")] });
  await expect.poll(() => messages(heard()).at(-1)).toBe("survival new");
}, 20_000);

const REMOVE = ["DELETE", "/api/servers/survival"] as const;

test("of a server that is removed no line goes out any more, also none that waits, and a page that opens later gets none", async () => {
  const { page, follow, parts } = await filled();
  const [survival, creative] = [await follow("survival"), await follow("creative")];
  const adam = await page("adam");
  const open = await adam.listen();
  // More than go out in a second: some wait for their tick, the others for the line that counts them.
  await survival(...Array.from({ length: 300 }, (_, i) => `${i}`));
  expect(await adam.call(...REMOVE)).toEqual([204, ""]);
  await survival("too late");
  await creative("goes on");
  const later = await adam.listen();
  for (let i = 0; i < 10; i++) vi.advanceTimersByTime(TICK);
  await settle();
  const after = open.heard().slice(open.heard().findIndex(({ type }) => type === "removed"));
  expect(after[0]).toEqual({ type: "removed", serverId: "survival" });
  expect([messages(after), messages(later.heard()), parts.logs.tail("survival", 1e6)]).toEqual([["creative goes on"], ["creative goes on"], []]);
});

test("a removal that fails keeps the log and goes on reading it", async () => {
  const { page, follow, parts } = await filled();
  const survival = await follow("survival");
  const adam = await page("adam");
  const open = await adam.listen();
  await survival("waits");
  parts.db.exec("CREATE TRIGGER full BEFORE DELETE ON roles BEGIN SELECT raise(ABORT, 'disk full'); END");
  expect((await adam.send(...REMOVE)).statusCode).toBe(500);
  await survival("new");
  vi.advanceTimersByTime(TICK);
  await settle();
  const lines = ["survival waits", "survival new"];
  expect([messages(open.heard()), messages((await adam.listen()).heard())]).toEqual([lines, lines]);
});

test("a slow page is not told how many lines of a removed server it missed", async () => {
  const { page, parts, ids } = await filled();
  const adam = await page("adam");
  const [{ id }] = parts.sessions.list(ids.adam);
  const response = { writableEnded: false, req: { socket: { destroyed: false } } } as ServerResponse;
  const out = parts.live.open({ session: id, account: ids.adam, token: adam.cookies.get("specula")!, response }) as Readable;
  const lines: LogLine[] = [{ level: "info", message: "x".repeat(MAX_WAITING_FOR_LOG), source: "", time: "" }];
  for (const serverId of ["survival", "survival", "creative", "creative"]) parts.live.send({ type: "log", serverId, lines });
  expect(await adam.call(...REMOVE)).toEqual([204, ""]);
  let text = "";
  out.setEncoding("utf8").on("data", (part: string) => (text += part));
  await settle();
  parts.live.look();
  await settle();
  expect(text).toContain('"type":"removed"');
  const told = text.split("\n\n").filter((part) => part.includes("left out here"));
  expect(told.map((part) => JSON.parse(part.slice(6)).serverId)).toEqual(["creative"]);
});

test("a line that stands for others counts as many", () => {
  expect([leftOut(1).message, leftOut(12_345).message]).toEqual(["1 line left out here, too many at once.", "12,345 lines left out here, too many at once."]);
  expect(countOf([leftOut(5), { level: "info", message: "", source: "", time: "" }])).toBe(6);
  expect(MAX_WAITING_FOR_LOG).toBe(256 * 1024);
});

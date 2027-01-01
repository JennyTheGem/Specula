import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { LogLine } from "../../shared/server.ts";
import { DockerError, type DockerHelper } from "./dockerHelper.ts";
import { createServerLogs, KEPT, RATE, TICK } from "./serverLog.ts";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));
afterEach(() => void vi.useRealTimers());
/** What is under way arrives. Times of the follower itself are real and short. */
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const START = Date.UTC(2026, 0, 1, 12);
/** A line as Docker gives it, so many ms after the start. */
const at = (ms: number, text: string) => `${new Date(START + ms).toISOString().slice(0, -1)}000000Z ${text}\n`;
const many = (count: number, text = (i: number) => `line ${i}`) => Array.from({ length: count }, (_, i) => at(i, text(i))).join("");

type State = Awaited<ReturnType<DockerHelper["state"]>>;
const state = (running: boolean) => ({ running }) as State;

/** Logs with a helper that only pretends. Each call for a log opens the next stream. */
function setUp(pauses = { first: 10, longest: 80, steady: 60_000 }) {
  const sent: { id: string; lines: LogLine[] }[] = [];
  const logs = createServerLogs((id, lines) => sent.push({ id, lines }), pauses);
  onTestFinished(() => logs.close());
  const asked: { from: object; follow: boolean; when: number }[] = [];
  const streams: PassThrough[] = [];
  const now: { state: State | Error; fails: boolean } = { state: state(true), fails: false };
  const helper: Pick<DockerHelper, "logs" | "state"> = {
    async state() {
      if (now.state instanceof Error) throw now.state;
      return now.state;
    },
    async logs(_, from, follow) {
      asked.push({ from, follow, when: performance.now() });
      if (now.fails) throw new DockerError("noHelper");
      const stream = new PassThrough();
      streams.push(stream);
      return stream;
    },
  };
  const texts = (id = "survival") => logs.tail(id, Infinity).map(({ message }) => message);
  const begin = async (id = "survival", since = START) => {
    logs.follow(helper, id, since);
    await settle();
    return streams.at(-1)!;
  };
  return { logs, sent, asked, streams, now, helper, texts, begin };
}

test("lines go out with the next tick, and stay to be read later", async () => {
  const { begin, sent, texts } = setUp();
  const stream = await begin();
  stream.write(at(0, "[12:00:00] [Server thread/INFO]: one") + at(1, "two"));
  await settle();
  expect(sent).toEqual([]);
  vi.advanceTimersByTime(TICK);
  expect(sent).toEqual([{ id: "survival", lines: [expect.objectContaining({ message: "one" }), expect.objectContaining({ message: "two" })] }]);
  expect(texts()).toEqual(["one", "two"]);
  vi.advanceTimersByTime(TICK * 10);
  expect([sent.length, vi.getTimerCount()]).toEqual([1, 0]);
});

test("at most 2,000 lines and 500 KB are kept, the newest", async () => {
  const { begin, logs, texts } = setUp();
  (await begin()).write(many(5000));
  await settle(50);
  expect([texts().length, texts()[0], texts().at(-1)]).toEqual([KEPT.lines, "line 3000", "line 4999"]);
  (await begin("big")).write(many(1000, (i) => `${i} ${"\u{1f600}".repeat(900)}`));
  await settle(50);
  const big = logs.tail("big", Infinity);
  const size = Buffer.byteLength(big.map((line) => JSON.stringify(line)).join(""));
  expect(size).toBeLessThanOrEqual(KEPT.size);
  expect(size).toBeGreaterThan(KEPT.size - 5000);
  expect(big.at(-1)!.message.startsWith("999 ")).toBe(true);
});

test("the tail is the newest lines that fit", async () => {
  const { begin, logs } = setUp();
  (await begin()).write(many(100));
  await settle();
  const tail = logs.tail("survival", 1000);
  expect(Buffer.byteLength(tail.map((line) => JSON.stringify(line)).join(""))).toBeLessThanOrEqual(1000);
  expect([tail.length > 5, tail.at(-1)!.message]).toEqual([true, "line 99"]);
  expect([logs.tail("survival", 0), logs.tail("nobody", 1000)]).toEqual([[], []]);
});

test("a flood: at most 200 lines and 50 KB in any second, and one line says how many were left out", async () => {
  for (const text of [(i: number) => `line ${i}`, (i: number) => `${i} ${"x".repeat(1500)}`]) {
    const { begin, sent, streams } = setUp();
    await begin();
    const ticks: LogLine[][] = [];
    let written = 0;
    for (let tick = 0; tick < 12; tick++) {
      if (tick < 8) streams[0].write(Array.from({ length: 300 }, () => at(written, text(written++))).join(""));
      await settle(10);
      const before = sent.length;
      vi.advanceTimersByTime(TICK);
      ticks.push(sent.slice(before).flatMap(({ lines }) => lines));
    }
    for (let i = 0; i + 4 <= ticks.length; i++) {
      const second = ticks.slice(i, i + 4).flat();
      expect(second.length).toBeLessThanOrEqual(RATE.lines);
      expect(second.reduce((sum, line) => sum + Buffer.byteLength(JSON.stringify(line)), 0)).toBeLessThanOrEqual(RATE.size);
      expect(second.filter(({ source }) => source === "Specula").length).toBeLessThanOrEqual(1);
    }
    // Each line was sent or counted, and the count stands where they are missing.
    let next = 0;
    for (const { message, source } of ticks.flat()) {
      if (source === "Specula") next += Number(/^([\d,]+) lines left out here/.exec(message)![1].replaceAll(",", ""));
      else expect(message.split(" ")[message.startsWith("line") ? 1 : 0]).toBe(`${next++}`);
    }
    expect(next).toBe(written);
  }
});

test("what waits can go out at once, and then not again", async () => {
  const { begin, logs, sent } = setUp();
  (await begin()).write(at(0, "one"));
  await settle();
  logs.flush();
  vi.advanceTimersByTime(TICK * 3);
  expect(sent.map(({ lines }) => lines.map(({ message }) => message))).toEqual([["one"]]);
});

test("with what waits goes how many were left out, and a page that opens then is not told of them", async () => {
  const { begin, logs, streams, sent } = setUp();
  (await begin()).write(many(600));
  await settle();
  logs.flush();
  vi.advanceTimersByTime(TICK * 12);
  streams[0].write(at(1000, "next"));
  await settle();
  vi.advanceTimersByTime(TICK);
  expect(sent.map(({ lines }) => lines.at(-1)!.message)).toEqual(["400 lines left out here, too many at once.", "next"]);
});

test("a log that breaks off goes on where it was, no line twice and none missing", async () => {
  const { begin, streams, asked, texts } = setUp();
  (await begin()).write(at(0, "one") + at(5, "same") + at(5.5, "same") + at(7, "half a li").trimEnd());
  await settle();
  streams[0].destroy(new Error("gone"));
  await settle(60);
  expect(asked.map(({ from, follow }) => ({ from, follow }))).toEqual([{ from: { tail: KEPT.lines }, follow: true }, { from: { tail: KEPT.lines }, follow: true }]);
  streams[1].write(at(0, "one") + at(5, "same") + at(5.5, "same") + at(7, "half a line") + at(8, "two"));
  await settle();
  expect(texts()).toEqual(["one", "same", "same", "half a line", "two"]);
});

test("a clock that is set back takes no line away and brings none twice", async () => {
  const HOUR = 3_600_000;
  for (const cutAfter of [1, 2, 3]) {
    const { begin, streams, texts } = setUp();
    const all = [at(HOUR, "one"), at(1.5 * HOUR, "two"), at(0.5 * HOUR, "an hour again"), at(0.5 * HOUR + 1, "new")];
    // Docker still has the run before.
    const last = at(0, "the last run");
    (await begin("survival", START + HOUR)).write(last + all.slice(0, cutAfter).join(""));
    await settle();
    streams[0].destroy();
    await settle();
    streams[1].write(last + all.slice(0, 3).join(""));
    await settle();
    streams[1].write(all[3]);
    await settle();
    expect(texts()).toEqual(["one", "two", "an hour again", "new"]);
  }
});

test("a start that lies ahead, from a clock that was wrong then, hides no line", async () => {
  const { begin, texts } = setUp();
  (await begin("survival", Date.now() + 86_400_000)).write(at(0, "one") + at(1, "two"));
  await settle();
  expect(texts()).toEqual(["one", "two"]);
});

test("a clock that is set back before the start brings back nothing of the last run", async () => {
  const { begin, streams, texts } = setUp();
  const all = at(-5, "the last run") + at(0, "one");
  (await begin()).write(all);
  await settle();
  const clock = vi.spyOn(Date, "now").mockReturnValue(START - 1000);
  onTestFinished(() => clock.mockRestore());
  streams[0].destroy();
  await settle();
  streams[1].write(all + at(-500, "two"));
  await settle();
  expect(texts()).toEqual(["one", "two"]);
});

test("once a log was open for long enough, the pauses start small again", async () => {
  const { begin, streams, asked } = setUp({ first: 10, longest: 10_000, steady: 50 });
  await begin();
  for (let i = 0; i < 4; i++) {
    await settle(60);
    streams.at(-1)!.destroy();
    // 80 for the last one, would they go on growing.
    await settle(45);
    expect(asked.length).toBe(i + 2);
  }
});

test("everyone else gets their turn while a flood is read", async () => {
  const { logs, helper, texts } = setUp();
  let chunks = 0;
  const flood = function* () {
    while (chunks < 300) yield Buffer.from(at(chunks, `${chunks++}`));
  };
  logs.follow({ ...helper, logs: async () => Readable.from(flood(), { objectMode: false }) }, "survival", START);
  let turns = 0;
  while (texts().length < 300) {
    await new Promise(setImmediate);
    turns++;
  }
  expect(turns).toBeGreaterThan(100);
});

test("a new start still sends what the last run wrote", async () => {
  const { begin, sent } = setUp();
  (await begin()).write(many(RATE.lines + 50));
  await settle();
  await begin();
  const messages = sent.flatMap(({ lines }) => lines.map(({ message }) => message));
  expect([messages.length, messages.at(-2), messages.at(-1)]).toEqual([RATE.lines + 1, "line 199", "50 lines left out here, too many at once."]);
});

test("while the helper is gone it asks again after a pause that grows, and never in between", async () => {
  const { begin, asked, now, helper, logs, texts } = setUp({ first: 20, longest: 100, steady: 60_000 });
  now.fails = true;
  logs.follow(helper, "survival", START);
  await settle(500);
  const gaps = asked.slice(1).map(({ when }, i) => when - asked[i].when);
  expect(asked.length).toBeGreaterThanOrEqual(4);
  expect(asked.length).toBeLessThanOrEqual(8);
  [20, 40, 80, 100].slice(0, gaps.length).forEach((least, i) => expect(gaps[i]).toBeGreaterThanOrEqual(least - 2));
  now.fails = false;
  now.state = new DockerError("late");
  await settle(200);
  now.state = state(true);
  await settle(200);
  const stream = await begin();
  stream.write(at(0, "back"));
  await settle();
  expect(texts()).toEqual(["back"]);
});

test("a server that stops: its last lines are read, then nobody asks any more, and the log stays until the next start", async () => {
  const { begin, streams, asked, now, texts } = setUp();
  (await begin()).write(at(0, "Stopping server"));
  await settle();
  now.state = state(false);
  streams[0].end();
  await settle(60);
  expect(asked.at(-1)).toMatchObject({ follow: false, from: { tail: KEPT.lines } });
  streams[1].end(at(0, "Stopping server") + at(3, "All dimensions are saved"));
  await settle(150);
  expect([asked.length, texts()]).toEqual([2, ["Stopping server", "All dimensions are saved"]]);
  // The container still has the log of the run before.
  now.state = state(true);
  (await begin("survival", START + 10_000)).write(at(0, "Stopping server") + at(3, "All dimensions are saved") + at(10_000, "Starting"));
  await settle();
  expect(texts()).toEqual(["Starting"]);
});

test("a container that is gone ends it, however that is heard", async () => {
  for (const gone of [null, new DockerError("missing")]) {
    const { begin, streams, asked, now } = setUp();
    await begin();
    now.state = gone;
    streams[0].end();
    await settle(150);
    expect(asked.length).toBe(1);
  }
});

test("who stops following, forgets a server or starts it again closes the stream for real", async () => {
  const { begin, logs, streams, asked, texts } = setUp();
  (await begin()).write(at(0, "one"));
  await settle();
  logs.stop("survival");
  await settle(60);
  expect([streams[0].destroyed, asked.length, texts()]).toEqual([true, 1, ["one"]]);
  await begin();
  await begin();
  expect(streams.map(({ destroyed }) => destroyed)).toEqual([true, true, false]);
  streams[2].write(at(0, "one"));
  await settle();
  logs.forget("survival");
  await settle(60);
  expect([streams[2].destroyed, asked.length, texts()]).toEqual([true, 3, []]);
});

test("one that is stopped while its log still opens closes that one too", async () => {
  const { logs, helper, streams } = setUp();
  const slow = { ...helper, logs: async (...what: Parameters<typeof helper.logs>) => (await settle(30), helper.logs(...what)) };
  logs.follow(slow, "survival", START);
  await settle(10);
  logs.stop("survival");
  await settle(60);
  expect(streams.map(({ destroyed }) => destroyed)).toEqual([true]);
});

test("pages that cannot be told end nothing, and the warning has no line of the log", async () => {
  const warned = vi.spyOn(process, "emitWarning").mockReturnValue();
  onTestFinished(() => warned.mockRestore());
  const { helper, streams } = setUp();
  const logs = createServerLogs(() => {
    throw new Error("disk");
  });
  onTestFinished(() => logs.close());
  logs.follow(helper, "survival", START);
  await settle();
  streams[0].write(at(0, "a secret"));
  await settle();
  vi.advanceTimersByTime(TICK);
  expect(warned.mock.calls.map(([error]) => `${error}`)).toEqual(["Error: disk"]);
  expect(logs.tail("survival", Infinity)).toHaveLength(1);
});

import { addAbortSignal } from "node:stream";
import { setImmediate as breathe, setTimeout as sleep } from "node:timers/promises";
import type { LogLine } from "../../shared/server.ts";
import { DockerError, type DockerHelper } from "./dockerHelper.ts";
import { readLines, tidyLine } from "./logLines.ts";

/** What is kept of each server. A size is in bytes as JSON, the way a page gets it. */
export const KEPT = { lines: 2000, size: 500 * 1024 };
/** What goes out in a second for each server. */
export const RATE = { lines: 200, size: 50 * 1024 };
/** How often it goes out, in ms, and how many times that is in a second. */
export const TICK = 250;
const TICKS = 1000 / TICK;
/** In ms. After a log broke off it waits longer each time, and starts over once one was open for so long. */
const PAUSES = { first: 1000, longest: 30_000, steady: 60_000 };

/** For how many lines one stands: itself, or those that were left out. */
const counts = new WeakMap<LogLine, number>();
export const countOf = (lines: LogLine[]) => lines.reduce((sum, line) => sum + (counts.get(line) ?? 1), 0);
const timeNow = () => new Date().toTimeString().slice(0, 8);
/** In English like everything else in Minecraft's log. */
export function leftOut(count: number): LogLine {
  const line: LogLine = { level: "warn", message: `${count.toLocaleString("en")} ${count === 1 ? "line" : "lines"} left out here, too many at once.`, source: "Specula", time: timeNow() };
  counts.set(line, count);
  return line;
}
/** With the comma after it. */
const sizeOf = (line: LogLine) => Buffer.byteLength(JSON.stringify(line)) + 1;

type Sized = { line: LogLine; size: number };
type Log = {
  /** The newest lines. Those before first are gone already. */
  kept: (Sized | undefined)[];
  first: number;
  size: number;
  /** What goes out with the next tick. */
  fresh: LogLine[];
  /** What each tick of the last second sent or will send, the newest last. */
  sent: { lines: number; size: number }[];
  skipped: number;
  /** In ticks, since one line said how many were skipped. */
  told: number;
  stop: AbortController;
};
const newLog = (): Log => ({ kept: [], first: 0, size: 0, fresh: [], sent: [{ lines: 0, size: 0 }], skipped: 0, told: TICKS, stop: new AbortController() });

export type ServerLogs = ReturnType<typeof createServerLogs>;

/** The logs of the Minecraft servers, in memory only. send gives lines to the open pages. They never go into Specula's own log. */
export function createServerLogs(send: (serverId: string, lines: LogLine[]) => void, pauses = PAUSES) {
  const logs = new Map<string, Log>();
  let timer: NodeJS.Timeout | undefined;

  const fits = ({ sent }: Log, size: number) => sent.reduce((sum, one) => sum + one.lines, 1) <= RATE.lines && sent.reduce((sum, one) => sum + one.size, size) <= RATE.size;
  function queue(log: Log, line: LogLine, size: number) {
    const now = log.sent.at(-1)!;
    now.lines++;
    now.size += size;
    log.fresh.push(line);
  }
  function add(log: Log, line: LogLine) {
    const size = sizeOf(line);
    log.kept.push({ line, size });
    log.size += size;
    while (log.size > KEPT.size || log.kept.length - log.first > KEPT.lines) {
      log.size -= log.kept[log.first]!.size;
      log.kept[log.first++] = undefined;
    }
    if (log.first > KEPT.lines) log.first = (log.kept.splice(0, log.first), 0);
    // After the first one that is skipped the others are too, until a line says so.
    if (log.skipped || !fits(log, size)) log.skipped += counts.get(line) ?? 1;
    else queue(log, line, size);
    timer ??= setInterval(tick, TICK).unref();
  }

  /** One line for those that were skipped. */
  function tell(log: Log, always = false) {
    const line = leftOut(log.skipped);
    if (!always && !fits(log, sizeOf(line))) return;
    queue(log, line, sizeOf(line));
    log.skipped = log.told = 0;
  }
  function flush(id: string, log: Log) {
    if (!log.fresh.length) return;
    const lines = log.fresh;
    log.fresh = [];
    try {
      send(id, lines);
    } catch (error) {
      // Such as a disk that fails when the rights are read. The lines are kept.
      process.emitWarning(error instanceof Error ? error : String(error));
    }
  }
  function tick() {
    let quiet = true;
    for (const [id, log] of logs) {
      flush(id, log);
      log.told++;
      log.sent.push({ lines: 0, size: 0 });
      if (log.sent.length > TICKS) log.sent.shift();
      if (log.skipped && log.told >= TICKS) tell(log);
      quiet &&= !log.skipped && log.sent.every(({ lines }) => !lines);
    }
    if (!quiet) return;
    clearInterval(timer);
    timer = undefined;
  }

  /** All that waits, also how many were skipped. */
  function flushNow(id: string, log: Log) {
    if (log.skipped) tell(log, true);
    flush(id, log);
  }

  /** Reads until the container stands still, is gone or nobody wants it any more. */
  async function read(helper: Pick<DockerHelper, "logs" | "state">, id: string, since: number, log: Log) {
    const { signal } = log.stop;
    // The stamps of the newest lines read, also of the last run. Not only the last: a clock can be set back.
    const stamps = new BigInt64Array(KEPT.lines);
    let count = 0;
    let old = true;
    for (let pause = pauses.first; ; pause = Math.min(pause * 2, pauses.longest)) {
      const began = performance.now();
      try {
        // First: a log that ends by itself was whole only when the server stood still already.
        const state = await helper.state(id);
        if (signal.aborted || !state) return;
        const stream = await helper.logs(id, { tail: KEPT.lines }, state.running);
        const known = new Set(stamps.subarray(0, count));
        const take = readLines((line, stamp) => {
          if (known.has(stamp)) return;
          stamps[count++ % KEPT.lines] = stamp;
          // Of the last run. A start that lies ahead is from a clock that was set back since, it says nothing.
          if (old && stamp / 1_000_000n < since && since <= Date.now()) return;
          old = false;
          add(log, line);
        });
        for await (const chunk of addAbortSignal(signal, stream) as AsyncIterable<Buffer>) {
          take(chunk);
          // A flood would keep everyone else waiting.
          await breathe();
        }
        if (!state.running) return;
      } catch (error) {
        if (error instanceof DockerError && error.problem === "missing") return;
      }
      if (performance.now() - began >= pauses.steady) pause = pauses.first;
      await sleep(pause, undefined, { signal, ref: false }).catch(() => {});
      if (signal.aborted) return;
    }
  }

  const stop = (id: string) => logs.get(id)?.stop.abort();
  return {
    /**
     * serverControl.ts calls this one. After each start, and for each server that runs when Specula starts: since is when the container started, in ms.
     * Takes the place of the last run's log. Ends by itself once the container stands still, and the lines stay.
     */
    follow(helper: Pick<DockerHelper, "logs" | "state">, id: string, since: number) {
      stop(id);
      const before = logs.get(id);
      if (before) flushNow(id, before);
      const log = newLog();
      logs.set(id, log);
      void read(helper, id, since, log);
    },
    /** Adds what Minecraft does not log: a typed command and what it answered. Nothing for a server that has no log, such as a removed one. */
    write(id: string, text: string, source: string, level: LogLine["level"] = "info") {
      const log = logs.get(id);
      if (!log) return;
      const lines = text.split("\n");
      for (const message of lines.slice(0, KEPT.lines)) add(log, { level, message: tidyLine(message), source, time: timeNow() });
      if (lines.length > KEPT.lines) add(log, leftOut(lines.length - KEPT.lines));
    },
    /** Reads no further. The lines stay. */
    stop,
    /** For a removed server. */
    forget(id: string) {
      stop(id);
      logs.delete(id);
    },
    /** Sends what waits for its tick, so that a page which opens now gets each line once. */
    flush() {
      for (const [id, log] of logs) flushNow(id, log);
    },
    /** The newest lines of a server, at most so many bytes. */
    tail(id: string, size: number): LogLine[] {
      const { kept, first } = logs.get(id) ?? newLog();
      let from = kept.length;
      for (let left = size; from > first && (left -= kept[from - 1]!.size) >= 0; ) from--;
      return kept.slice(from).map((one) => one!.line);
    },
    close() {
      for (const id of logs.keys()) stop(id);
      clearInterval(timer);
    },
  };
}

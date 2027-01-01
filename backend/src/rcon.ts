import { connect } from "node:net";
import { StringDecoder } from "node:string_decoder";

import { asTyped, lineProblem } from "../../shared/command.ts";

// Packets as in https://minecraft.wiki/w/RCON: length, id, type, text, two zero bytes. The length counts what comes after it.
// Minecraft takes whatever one read gives it for one packet and closes the line when that does not fit (bugs.mojang.com, MC-87863).
const LOGIN = 3;
const COMMAND = 2;
/** A type Minecraft does not know. It says so, always in one packet, and only after everything before it. */
const UNKNOWN = 200;
const AROUND_TEXT = 10;
/** A part has at most 4096 letters, or bytes in older versions. One with fewer bytes is always the last. */
const FULL_PART = 4096;
/** 4096 letters of 4 bytes. */
const LONGEST_PACKET = AROUND_TEXT + 4 * FULL_PART;
/** In bytes, all packets of one answer. */
const MOST = 1024 * 1024;

export const MAX_WAITING = 20;
/** In ms. A command such as locate can hold up the whole game for that long. */
const ANSWER = 30_000;
/** In ms, for the connection and the login. The game's own work does not hold these up. */
const LOGIN_TIME = 10_000;
const FIRST_TRY = 1000;
const LAST_TRY = 30_000;

/**
 * command, long: nothing Minecraft can take. full: too many wait, or this one did for too long. offline: the line is not there, or broke while this one waited.
 * lost: the line broke. late: no whole answer in 30 seconds. answer: the server sent something wrong or too much.
 * closed: this side closed the line.
 */
export type RconProblem = "command" | "long" | "full" | "offline" | "lost" | "late" | "answer" | "closed";
/** Holds neither the command nor the password, so it can go into a log. */
export class RconError extends Error {
  readonly problem: RconProblem;
  /** False: it never went out. True: nobody knows whether it ran. Look at what it should have done, never just send it again. */
  readonly mayHaveRun: boolean;
  constructor(problem: RconProblem, mayHaveRun = false) {
    super(`RCON: ${problem}, ${mayHaveRun ? "the command may have run" : "the command was not sent"}`);
    this.name = "RconError";
    this.problem = problem;
    this.mayHaveRun = mayHaveRun;
  }
}

/** connecting: also after the line broke, it tries again by itself. That alone is no crash. wrongPassword: it goes on trying, but rarely. */
export type RconState = "connecting" | "connected" | "wrongPassword";
export type Rcon = {
  /**
   * Takes a command without the slash, as tidyCommand gives it and as Api.command and Server.commands have it: "list uuids".
   * One that still starts with a slash has it in its name: "/wand" is what someone types as "//wand".
   * They run one after the other in their order. Fails with an RconError only. longest: in ms, one that still waits after that is not sent.
   * The answer is text from strangers, such as player names and mods, exactly as it came: never trust it, show it as text only.
   */
  send(command: string, longest?: number): Promise<string>;
  readonly state: RconState | "closed";
  /** Why no command can go out right now, null when one can. */
  readonly blocked: "closed" | "offline" | "full" | null;
  /** For good. Whatever waits fails, and nothing of it keeps the process running. */
  close(): void;
};
/** Never from a browser. onState hears each new state right after it came, but not "closed". What it throws only goes into the log. starts: the server is still on its way, so there is a try every second until it was connected once. */
export type RconOptions = { host: string; port: number; password: string; starts?: boolean; onState?: (state: RconState) => void };

type Job = { command: string; resolve: (answer: string) => void; reject: (error: RconError) => void };

function packet(id: number, type: number, text: string) {
  const size = Buffer.byteLength(text);
  const bytes = Buffer.alloc(4 + AROUND_TEXT + size);
  bytes.writeInt32LE(AROUND_TEXT + size, 0);
  bytes.writeInt32LE(id, 4);
  bytes.writeInt32LE(type, 8);
  bytes.write(text, 12);
  return bytes;
}

/** The one line to a Minecraft server. It stays open and connects again when it breaks. */
export function openRcon({ host, port, password, starts = false, onState }: RconOptions): Rcon {
  if (lineProblem(password)) throw new Error("RCON cannot take this password");
  let state: Rcon["state"] = "connecting";
  let waiting: Job[] = [];
  let line: ReturnType<typeof openLine> | null = null;
  let again: NodeJS.Timeout | undefined;
  let pause = FIRST_TRY;

  const change = async (next: RconState) => {
    if (state === next) return;
    state = next;
    try {
      // After the whole read, or a command sent from in there takes what was sent ahead for its answer.
      await null;
      if ((state as Rcon["state"]) !== "closed") await onState?.(next);
    } catch (error) {
      console.error(error);
    }
  };

  function openLine() {
    const socket = connect({ host, port, noDelay: true });
    /** The one packet that is being read, whatever pieces it comes in. */
    const read = Buffer.allocUnsafe(4 + LONGEST_PACKET);
    let filled = 0;
    let lastId = 1;
    let running: { job: Job; id: number; end: number | null; text: string; size: number; decoder: StringDecoder } | null = null;
    let timer = setTimeout(() => stop("late"), LOGIN_TIME);

    /** Ends this line. What ran may have run, what waited did not. */
    function stop(problem: RconProblem, wrongPassword = false) {
      if (line !== own) return;
      line = null;
      clearTimeout(timer);
      socket.destroy();
      const left = waiting;
      waiting = [];
      running?.job.reject(new RconError(problem, true));
      for (const job of left) job.reject(new RconError(problem === "closed" ? "closed" : "offline"));
      if (problem === "closed") return;
      again = setTimeout(() => void (line = openLine()), wrongPassword ? LAST_TRY : pause);
      if (!starts) pause = Math.min(LAST_TRY, 2 * pause);
      void change(wrongPassword ? "wrongPassword" : "connecting");
    }

    function next() {
      if (running || state !== "connected") return;
      // Began before the question, so it is no answer to it.
      if (filled && waiting.length) return stop("answer");
      const job = waiting.shift();
      if (!job) return;
      const id = ++lastId;
      running = { job, id, end: null, text: "", size: 0, decoder: new StringDecoder("utf8") };
      timer = setTimeout(() => stop("late"), ANSWER);
      socket.write(packet(id, COMMAND, job.command));
    }

    /** One whole packet. */
    function take(id: number, text: Buffer) {
      if (state !== "connected") {
        if (id === -1) return stop("answer", true);
        if (id !== 1) return stop("answer");
        clearTimeout(timer);
        starts = false;
        return void change("connected");
      }
      // Nobody asked, or it answers something else.
      if (!running || (id !== running.id && id !== running.end)) return stop("answer");
      if (id === running.id) {
        running.size += 4 + AROUND_TEXT + text.length;
        if (running.size > MOST) return stop("answer");
        running.text += running.decoder.write(text);
        // More may come, and only the answer to this one says that nothing does.
        if (text.length >= FULL_PART && !running.end) socket.write(packet((running.end = ++lastId), UNKNOWN, ""));
        if (running.end) return;
      }
      clearTimeout(timer);
      pause = FIRST_TRY;
      const { job, text: answer, decoder } = running;
      running = null;
      job.resolve(answer + decoder.end());
    }

    socket.on("connect", () => void (line === own && socket.write(packet(1, LOGIN, password))));
    socket.on("data", (piece) => {
      for (let at = 0; at < piece.length && line === own; ) {
        const whole = filled < 4 ? 4 : 4 + read.readInt32LE(0);
        const copied = piece.copy(read, filled, at, at + whole - filled);
        at += copied;
        filled += copied;
        if (filled < whole) break;
        if (whole === 4) {
          const length = read.readInt32LE(0);
          if (length < AROUND_TEXT || length > LONGEST_PACKET) return stop("answer");
          continue;
        }
        filled = 0;
        take(read.readInt32LE(4), read.subarray(12, whole - 2));
      }
      // Only now, or what came behind an answer would count for the next command.
      if (line === own) next();
    });
    for (const event of ["error", "end", "close"]) socket.on(event, () => stop("lost"));

    const own = { stop, next };
    return own;
  }

  const blocked = () => (state === "closed" ? "closed" : state !== "connected" ? "offline" : waiting.length >= MAX_WAITING ? "full" : null);

  line = openLine();
  return {
    send(command, longest) {
      const problem = lineProblem(command) ?? blocked();
      if (problem) return Promise.reject(new RconError(problem));
      return new Promise((resolve, reject) => {
        // Minecraft takes one slash off again.
        const job = { command: asTyped(command), resolve, reject };
        waiting.push(job);
        line?.next();
        if (!longest || !waiting.includes(job)) return;
        setTimeout(() => {
          if (!waiting.includes(job)) return;
          waiting = waiting.filter((other) => other !== job);
          reject(new RconError("full"));
        }, longest).unref();
      });
    },
    get state() {
      return state;
    },
    get blocked() {
      return blocked();
    },
    close() {
      state = "closed";
      clearTimeout(again);
      line?.stop("closed");
    },
  };
}

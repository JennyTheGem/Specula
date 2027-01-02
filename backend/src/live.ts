import type { ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { can } from "../../shared/access.ts";
import type { Account } from "../../shared/contract.ts";
import type { CopyProblem, DiskSpace, LogLine, ServerEvent } from "../../shared/server.ts";
import { eventFor } from "../../shared/visible.ts";
import { accountOf } from "./auth/gate.ts";
import type { Sessions } from "./auth/sessions.ts";
import { readCalls } from "./calls.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import type { Clock, Parts } from "./parts.ts";
import { countOf, leftOut, type ServerLogs } from "./serverLog.ts";
import { allServers } from "./servers.ts";
import type { Usage } from "./usage.ts";

/** How often session, account and main owner of every open stream are read again. */
export const LOOK = 5000;
/** Every so many looks a comment keeps the connection open. */
export const BEATS = 4;
/** So many streams of one account can be open, one more closes its oldest. */
export const MAX_STREAMS = 50;
/** A stream with more bytes waiting is cut. */
export const MAX_WAITING = 1024 * 1024;
/** With so many waiting it gets no lines of a log any more, only the rest. */
export const MAX_WAITING_FOR_LOG = 256 * 1024;
/** What a page that opens gets of each log, and of all together, so that many servers do not cut it off. */
export const FIRST_LOG = { each: 50 * 1024, all: 512 * 1024 };
/** How long an ended stream may take to send what is left. */
const LAST = 1000;

/** One open page. response is what it is sent on, missed how many lines of each log it was too slow for. */
type Stream = { out: Readable; response: ServerResponse; session: string; account: string; token: string; missed: Map<string, number> };
/** Who opens one. session is the public id, token what its cookie says. */
type Opening = Pick<Stream, "session" | "account" | "token" | "response">;

export type Live = {
  /** Tells every open page that may hear it. Inside a change it goes out once that is written, never when it threw. */
  send(event: ServerEvent): void;
  /** The same for the pages of one account. */
  tell(account: string, event: ServerEvent): void;
  /** A server is being removed. Call it in that change, before its roles go: whoever sees it now hears it once that is written. */
  removed(serverId: string): void;
  /** Opens a stream with everything there is. null: for nobody who is signed in, that answer is only a text. */
  open(who: Opening | null): Readable | string;
  /** Reads again whose streams may stay open, and ends the others. */
  look(): void;
  /** Hears after each look, so every 5 seconds while a page is open: another process may have changed something. */
  onLook(listener: () => void): void;
  /** Ends all of them for good. */
  close(): void;
};

/** Whether nobody can hear it any more. Not every such stream closes by itself. */
export const isLost = ({ response }: Pick<Stream, "response">) => response.writableEnded || response.req.socket.destroyed;
/** Sends what is left and ends it. Someone who never reads would keep it open. */
export function finish({ out, response }: Pick<Stream, "out" | "response">) {
  out.push(null);
  setTimeout(() => response.writableFinished || response.destroy(), LAST).unref();
}

const textOf = (event: ServerEvent) => `data: ${JSON.stringify(event)}\n\n`;

/** The live data of every open page. Who may hear an event is read when it is sent, never kept. */
export function createLive({ db, config, clock, sessions, logs, ownCopy, space, usage }: { db: Db; config: Config; clock: Clock; sessions: Sessions; logs: Pick<ServerLogs, "flush" | "tail">; ownCopy: () => CopyProblem | null; space: () => DiskSpace | null; usage: Usage }): Live {
  const streams = new Set<Stream>();
  const listeners: (() => void)[] = [];
  let timer: NodeJS.Timeout | undefined;
  let looks = 0;
  let closed = false;
  // What the open pages know. Another process can change both.
  let version = 0;
  let owner: string | undefined;

  const versionNow = () => db.pragma("data_version", { simple: true }) as number;
  const ownerNow = () => db.prepare<[], string>("SELECT account FROM owner").pluck().get();
  const write = ({ out }: Pick<Stream, "out">, event: ServerEvent) => void out.push(textOf(event));

  const forget = (stream: Stream) => {
    const was = streams.delete(stream);
    if (streams.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
    return was;
  };
  const end = (stream: Stream, last?: ServerEvent) => {
    if (!forget(stream)) return;
    if (last) write(stream, last);
    finish(stream);
  };

  /** Whose stream it is, as they are now. Null when it had to end. */
  const listener = (stream: Stream): Account | null => {
    const account = sessions.byId(stream.session) && accountOf(db, stream.account);
    if (!account) end(stream, { type: "ended" });
    else if (!account.ownPassword) end(stream, { type: "password", own: false });
    return streams.has(stream) ? account : null;
  };
  /** The same, and the token has to count still. After a new password or turning two-factor on the page has another one and connects again. */
  const sameBrowser = (stream: Stream) => {
    const account = listener(stream);
    if (!account || sessions.read(stream.token)) return account;
    end(stream);
    return null;
  };
  const give = (stream: Stream, event: ServerEvent) => {
    if (event.type === "removed") stream.missed.delete(event.serverId);
    write(stream, event);
    if (stream.out.readableLength > MAX_WAITING && forget(stream)) stream.response.destroy();
  };
  /** Lines go first when a page reads too slowly. Once it keeps up it is told how many. */
  const writeLog = (stream: Stream, serverId: string, lines: LogLine[]) => {
    const missed = stream.missed.get(serverId) ?? 0;
    if (stream.out.readableLength > MAX_WAITING_FOR_LOG) return void stream.missed.set(serverId, missed + countOf(lines));
    stream.missed.delete(serverId);
    write(stream, { type: "log", serverId, lines: missed ? [leftOut(missed), ...lines] : lines });
  };
  const deliver = (stream: Stream, event: ServerEvent) => {
    const account = listener(stream);
    const visible = account && eventFor(account, event);
    if (!visible) return;
    if (visible.type === "log") writeLog(stream, visible.serverId, visible.lines);
    else give(stream, visible);
  };
  const toAll = (event: ServerEvent) => {
    if (event.type === "owner") owner = event.id;
    if (event.type === "server") event = { type: "server", server: usage.fill(event.server) };
    for (const stream of [...streams]) deliver(stream, event);
  };

  /** Those of these servers that an account with an open page can see. */
  const seen = (ids: string[]) => {
    const accounts = [...streams].flatMap((stream) => listener(stream) ?? []);
    return ids.filter((id) => accounts.some((account) => can(account, id, "answer")));
  };

  const look = () => {
    try {
      for (const stream of [...streams]) {
        if (isLost(stream)) forget(stream);
        else if (sameBrowser(stream)) sessions.use(stream.session);
      }
      for (const stream of [...streams]) for (const serverId of stream.missed.keys()) deliver(stream, { type: "log", serverId, lines: [] });
      const before = { version, owner };
      version = versionNow();
      owner = ownerNow();
      if (owner !== undefined && owner !== before.owner) toAll({ type: "owner", id: owner });
      // A command on the machine wrote something. A new password ends links too.
      if (version !== before.version) {
        for (const type of ["accounts", "activity"] as const) toAll({ type });
        for (const server of allServers({ db, config, clock })) toAll({ type: "server", server });
      }
      usage.measure(seen);
      for (const listener of listeners) listener();
    } catch (error) {
      // Such as a disk that fails. Nothing is sent without such a look, so nobody hears too much.
      process.emitWarning(error instanceof Error ? error : String(error));
    }
  };
  const start = () => {
    version = versionNow();
    owner = ownerNow();
    looks = 0;
    timer = setInterval(() => {
      look();
      if (++looks % BEATS === 0) for (const { out } of streams) out.push(":\n\n");
    }, LOOK).unref();
  };

  const tell = (account: string, event: ServerEvent) => {
    for (const stream of [...streams]) if (stream.account === account) deliver(stream, event);
  };

  sessions.onEnd((ids, accounts) => {
    for (const stream of [...streams]) if (ids.includes(stream.session)) end(stream, { type: "ended" });
    for (const account of accounts) tell(account, { type: "sessions" });
  });

  return {
    send: (event) => sessions.after(() => toAll(event)),
    tell: (account, event) => sessions.after(() => tell(account, event)),
    removed(serverId) {
      const event: ServerEvent = { type: "removed", serverId };
      const theirs = [...streams].filter((stream) => {
        const account = accountOf(db, stream.account);
        return account && eventFor(account, event);
      });
      sessions.after(() => {
        for (const stream of theirs) if (streams.has(stream) && listener(stream)) give(stream, event);
      });
    },
    open(who) {
      if (closed) return "";
      // As a stream it takes four times the memory while a stranger does not read it.
      if (!who) return textOf({ type: "ended" });
      const out = new Readable({ read() {} });
      const stream = { ...who, out, missed: new Map() };
      // The others get what waits, this one finds it in the whole log.
      logs.flush();
      if (!timer) start();
      // First, so that an end from now on is heard. The gate has looked a moment ago.
      streams.add(stream);
      out.once("close", () => forget(stream));
      const account = sameBrowser(stream);
      if (!account) return out;
      const servers = allServers({ db, config, clock }).map(usage.fill);
      const each = Math.min(FIRST_LOG.each, FIRST_LOG.all / servers.length);
      const problem = ownCopy();
      const disk = space();
      const all: ServerEvent[] = [
        ...servers.map((server) => ({ type: "server" as const, server })),
        ...servers.map(({ id }) => ({ type: "log" as const, serverId: id, lines: logs.tail(id, each) })).filter(({ lines }) => lines.length),
        { type: "owner", id: ownerNow()! },
        { type: "skins", on: readCalls(db).skins },
        ...(problem ? [{ type: "ownCopy" as const, problem }] : []),
        ...(disk ? [{ type: "disk" as const, disk }] : []),
        { type: "password", own: true },
        { type: "minecraftName", name: account.minecraftName ?? null },
        { type: "ready" },
      ];
      for (const event of all) {
        const visible = eventFor(account, event);
        if (visible) write(stream, visible);
      }
      const theirs = [...streams].filter((other) => other.account === stream.account);
      if (theirs.length > MAX_STREAMS) end(theirs[0]);
      usage.measure(seen);
      return out;
    },
    look,
    onLook: (listener) => void listeners.push(listener),
    close() {
      closed = true;
      for (const stream of [...streams]) end(stream);
    },
  };
}

/** The one stream of everything live. */
export function events(app: FastifyInstance, { live, logs, cookies }: Parts) {
  // Without HEAD: nobody would read it, and it would stay open. The log has no line for each page that is closed.
  app.get("/api/events", { config: { access: "stream" }, exposeHeadRoute: false, logLevel: "warn" }, async (request, reply) => {
    const token = cookies.read(request, "session");
    const { me } = request;
    reply.headers({ "content-type": "text/event-stream", "x-accel-buffering": "no" });
    return reply.send(live.open(me && token !== null ? { session: me.session.id, account: me.account.id, token, response: reply.raw } : null));
  });
  app.addHook("preClose", async () => {
    live.close();
    logs.close();
  });
}

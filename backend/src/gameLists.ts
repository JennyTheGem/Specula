import { setTimeout as sleep } from "node:timers/promises";
import type { ServerState } from "../../shared/server.ts";
import type { Parts } from "./parts.ts";
import type { Rcon } from "./rcon.ts";
import { ServerFolderError } from "./serverFiles.ts";

/** In ms. look: how often the files are compared. broken: how often one that says nothing, it can take a second. most: how long the game may take for a change, asked every so often. waits: a change whose turn comes later than this after the request is refused. What it does then takes two times most, and a ban half of one more for the whitelist: so it ends before the 30 seconds after which the page gives up. */
export const LISTS = { look: 10_000, broken: 60_000, most: 5000, often: 500, waits: 15_000 };
/** The way to a server that answers, or null. */
export type Line = (id: string) => Rcon | null;
export type ListOptions = { say?: (line: string) => void; lists?: typeof LISTS };

/** So often a change or a repair is tried while someone else keeps changing the file. */
export const TRIES = 3;
export const isChanged = (error: unknown) => error instanceof ServerFolderError && error.problem === "changed";

/** What comes in time, null for anything else. */
export async function within<T>(most: number, work: Promise<T>): Promise<T | null> {
  const late = new AbortController();
  try {
    return await Promise.race([work, sleep(most, null, { signal: late.signal, ref: false })]).catch(() => null);
  } finally {
    late.abort();
  }
}

/** What the whitelists, the bans, the operators and the kicks of all servers share. what: how the log of the process calls it. */
export function createGameLists({ db }: Pick<Parts, "db">, line: Line, what: string, { say = console.log, lists: times = LISTS }: ListOptions = {}) {
  const stateOf = db.prepare<[string], ServerState>("SELECT state FROM servers WHERE id = ? AND removedAt IS NULL").pluck();
  const all = db.prepare<[], string>("SELECT id FROM servers WHERE removedAt IS NULL").pluck();
  const closed = new AbortController();
  const told = new Set<string>();
  const once = (id: string, error: unknown) => {
    const text = `${what} of ${id}: ${String(error)}`;
    if (!closed.signal.aborted && !told.has(text)) say((told.add(text), text));
  };
  const turns = new Map<string, Promise<unknown>>();

  return {
    times,
    say,
    once,
    isClosed: () => closed.signal.aborted,
    close: () => closed.abort(),
    stateOf: (id: string) => stateOf.get(id),
    isThere: (id: string) => stateOf.get(id) !== undefined,
    openLine(id: string) {
      const open = stateOf.get(id) === "online" ? line(id) : null;
      return open?.blocked === null ? open : null;
    },
    isBusy: (id: string) => turns.has(id),
    /** One at a time for each id, such as that of a server. */
    inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
      const mine = (turns.get(id) ?? Promise.resolve()).then(work);
      const end = mine.catch(() => {});
      turns.set(id, end);
      void end.then(() => turns.get(id) === end && turns.delete(id));
      return mine;
    },
    /** An answer that does not come in time is none. What was sent may still run. */
    ask: (open: Rcon, command: string, most = times.most) => within(most, open.send(command, most)),
    /** Looks at all servers, now and every 10 seconds. first hears them before the first look. */
    async begin(look: (id: string) => Promise<void>, first = (_ids: string[]) => {}) {
      let begun = false;
      while (!closed.signal.aborted) {
        try {
          const ids = all.all();
          if (!begun) first(ids);
          begun = true;
          await Promise.all(ids.map(look));
        } catch (error) {
          once("all servers", error);
        }
        await sleep(times.look, undefined, { signal: closed.signal, ref: false }).catch(() => {});
      }
    },
  };
}

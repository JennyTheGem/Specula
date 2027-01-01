import type { FastifyInstance } from "fastify";
import { setTimeout as sleep } from "node:timers/promises";
import type { Account } from "../../shared/contract.ts";
import { isPlayerName, isServerName, samePlayer } from "../../shared/playerName.ts";
import type { ServerState } from "../../shared/server.ts";
import { askAgain } from "./auth/gate.ts";
import { Refusal } from "./http/errors.ts";
import { closeRequests } from "./joinRequests.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";
import { readWhitelist, whitelistMark, writeWhitelist } from "./playerLists.ts";
import type { Rcon } from "./rcon.ts";
import { serverFiles, ServerFolderError } from "./serverFiles.ts";
import { serverNow, shownPlayers, whitelistOf } from "./servers.ts";

/** In ms. look: how often the files are compared. broken: how often one that says nothing, it can take a second. most: how long the game may take for a change, asked every so often. waits: a change whose turn comes later than this after the request is refused. With the lookup in it and two times most after it, it ends before the 30 seconds after which the page gives up. */
export const LISTS = { look: 10_000, broken: 60_000, most: 5000, often: 500, waits: 15_000 };

/** So often a change or a repair is tried while someone else keeps changing the file. */
const TRIES = 3;
const isChanged = (error: unknown) => error instanceof ServerFolderError && error.problem === "changed";

/** One player who comes onto the list, or leaves it with name null. done runs in the change that ends it, only when it worked: what belongs to it goes in there, such as the log. */
export type Edit = { uuid: string; name: string | null; done(): void };

/** Minecraft 1.12 has "and" before the last one. A strange name can look like two. */
const cut = (names: string) => names.split(/, | and /).flatMap((name) => name.trim() || []);
/** The names the game gives for `whitelist list`, null for anything else. */
function namesIn(answer: string) {
  if (!/^There are (?:no|\d+) /.test(answer)) return null;
  const colon = answer.indexOf(":");
  return colon < 0 ? [] : cut(answer.slice(colon + 1));
}
/** The list with this player as given. */
const withPlayer = (list: Player[], uuid: string, name: string | null) => [...list.filter((one) => one.uuid !== uuid), ...(name === null ? [] : [{ uuid, name }])];

export type Whitelist = ReturnType<typeof createWhitelist>;

/** The whitelists of all servers. Outside of maintenance the game's own file is right, SQLite follows it. line: the way to a server that answers, or null. */
export function createWhitelist(
  { config, db, clock, steady, sessions, live, skins }: Pick<Parts, "config" | "db" | "clock" | "steady" | "sessions" | "live" | "skins">,
  line: (id: string) => Rcon | null,
  { say = console.log, lists: times = LISTS }: { say?: (line: string) => void; lists?: typeof LISTS } = {},
) {
  const stateOf = db.prepare<[string], ServerState>("SELECT state FROM servers WHERE id = ? AND removedAt IS NULL").pluck();
  const isThere = (id: string) => stateOf.get(id) !== undefined;
  const save = db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name");
  const drop = db.prepare("DELETE FROM whitelist WHERE server = ? AND uuid = ?");
  const rowOf = db.prepare<[string, string], { row: number; name: string }>("SELECT rowid AS row, name FROM whitelist WHERE server = ? AND uuid = ?");
  // Another server can have the number by now.
  const moveTo = db.prepare("UPDATE whitelist SET rowid = @row WHERE server = @id AND uuid = @uuid AND NOT EXISTS (SELECT 1 FROM whitelist WHERE rowid = @row)");
  const all = db.prepare<[], string>("SELECT id FROM servers WHERE removedAt IS NULL").pluck();
  const filesOf = (id: string) => serverFiles(config.dataDir, id);

  const closed = new AbortController();
  /** The game has not read the file since it was written. */
  const due = new Set<string>();
  /** The files that said nothing at the last look. */
  const broken = new Map<string, { mark: string; until: number }>();
  const told = new Set<string>();
  const once = (id: string, error: unknown) => {
    const text = `Whitelist of ${id}: ${String(error)}`;
    if (!closed.signal.aborted && !told.has(text)) say((told.add(text), text));
  };

  const turns = new Map<string, Promise<unknown>>();
  /** One at a time for each server. */
  function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
    const mine = (turns.get(id) ?? Promise.resolve()).then(work);
    const end = mine.catch(() => {});
    turns.set(id, end);
    void end.then(() => turns.get(id) === end && turns.delete(id));
    return mine;
  }

  const tell = (id: string) => live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
  /** Inside a change. Writes only what is different, so the others keep their place. */
  function adopt(id: string, next: Player[]): boolean {
    if (!isThere(id)) return false;
    const before = new Map(whitelistOf(db, id).map(({ uuid, name }) => [uuid, name]));
    const gone = new Set(before.keys());
    let changed = false;
    for (const { uuid, name } of next) {
      gone.delete(uuid);
      if (before.get(uuid) === name) continue;
      save.run(id, uuid, name);
      if (!before.has(uuid)) skins.seen(uuid);
      changed = true;
    }
    for (const uuid of gone) {
      drop.run(id, uuid);
      skins.left(uuid);
    }
    return changed || gone.size > 0;
  }

  /** An answer that does not come in time is none. What was sent may still run. */
  async function ask(open: Rcon, command: string, most = times.most): Promise<string | null> {
    const late = new AbortController();
    try {
      return await Promise.race([open.send(command, most), sleep(most, null, { signal: late.signal, ref: false })]).catch(() => null);
    } finally {
      late.abort();
    }
  }
  const openLine = (id: string) => {
    const open = stateOf.get(id) === "online" ? line(id) : null;
    return open?.blocked === null ? open : null;
  };
  /** Whether the game now has this name as often as the saved list does. */
  async function took(id: string, open: Rcon, name: string) {
    const end = steady() + times.most;
    const left = () => Math.max(1, end - steady());
    if ((await ask(open, "whitelist reload")) === null) return false;
    for (;;) {
      const names = namesIn((await ask(open, "whitelist list", left())) ?? "");
      const count = (list: string[]) => list.filter((other) => samePlayer(other, name)).length;
      // Any other name is not found in there.
      if (names && (!isServerName(name) || count(names) === count(cut(whitelistOf(db, id).map((one) => one.name).join(", "))))) return true;
      if (steady() + times.often >= end) return false;
      await sleep(times.often, undefined, { ref: false });
    }
  }

  /** Over the file with this mark only, else it throws "changed". */
  const write = (id: string, over: string) => writeWhitelist(filesOf(id), whitelistOf(db, id), over);
  /** Takes over what changed in the file. counts is false when that says nothing: it is missing or broken, or empty and the game does not say so too. It reads the file every time: a mod can change it and set the old time again. */
  async function follow(id: string): Promise<{ counts: boolean; mark: string }> {
    const file = await readWhitelist(filesOf(id));
    const { mark } = file;
    if (file.state === "broken") broken.set(id, { mark, until: steady() + times.broken });
    else broken.delete(id);
    if (file.state !== "read") return { counts: false, mark };
    if (!file.entries.length && whitelistOf(db, id).length) {
      const open = openLine(id);
      if (!open || namesIn((await ask(open, "whitelist list")) ?? "")?.length !== 0) return { counts: false, mark };
    }
    sessions.change(() => {
      const before = new Set(whitelistOf(db, id).map(({ uuid }) => uuid));
      if (!adopt(id, file.entries)) return;
      closeRequests(db, id, file.entries.flatMap(({ uuid }) => (before.has(uuid) ? [] : uuid)));
      tell(id);
    });
    return { counts: true, mark };
  }
  /** Writes the list of SQLite where the file says nothing, or over what Specula wrote, given by its mark. True when the file of someone else counts instead. */
  async function mend(id: string, wrote: string | null = null): Promise<boolean> {
    for (let tries = 1, over = wrote; ; tries++) {
      if (over === null) {
        const { counts, mark } = await follow(id);
        if (counts) return true;
        if (!whitelistOf(db, id).length) return false;
        over = mark;
      }
      try {
        await write(id, over);
        return false;
      } catch (error) {
        if (!isChanged(error) || tries === TRIES) throw error;
        over = null;
      }
    }
  }
  async function reload(id: string) {
    const open = due.has(id) ? openLine(id) : null;
    if (open && (await ask(open, "whitelist reload")) !== null) due.delete(id);
  }
  /** Compares one server now. Never fails. calm: not one that said nothing a moment ago and is still the same. */
  const look = (id: string, calm = false) =>
    inTurn(id, async () => {
      if (closed.signal.aborted || !isThere(id)) return;
      const last = calm ? broken.get(id) : undefined;
      if (last && steady() < last.until && (await whitelistMark(filesOf(id))) === last.mark) return;
      // The game would lose everyone over a file that says nothing.
      if ((await follow(id)).counts) await reload(id);
    }).catch((error: unknown) => once(id, error));

  /** The one player is as before again in SQLite, in the same place. */
  const undo = (id: string, uuid: string, was: { row: number; name: string } | undefined) =>
    sessions.change(() => {
      if (!adopt(id, withPlayer(whitelistOf(db, id), uuid, was?.name ?? null))) return;
      if (was) moveTo.run({ id, uuid, row: was.row });
      tell(id);
    });
  /** The same in the file, when it is still the one this change wrote. What someone did in the game meanwhile stays, also with this player: then it is true. */
  async function takeBack(id: string, uuid: string, was: { row: number; name: string } | undefined, wrote: string | null) {
    due.add(id);
    let theirs = false;
    try {
      undo(id, uuid, was);
      theirs = await mend(id, wrote);
    } catch (error) {
      once(id, error);
    }
    void look(id);
    return theirs;
  }

  return {
    look,
    /** Compares all servers, now and every 10 seconds. */
    async begin() {
      let first = true;
      while (!closed.signal.aborted) {
        try {
          const ids = all.all();
          // A change can have broken off before the game read it.
          if (first) for (const id of ids) due.add(id);
          first = false;
          await Promise.all(ids.map((id) => look(id, true)));
        } catch (error) {
          once("all servers", error);
        }
        await sleep(times.look, undefined, { signal: closed.signal, ref: false }).catch(() => {});
      }
    },
    close: () => closed.abort(),

    /** Runs work inside sessions.change while nobody is being put on this list or taken off it. came: as for change. */
    between: (id: string, work: () => void, came = steady()): Promise<void> =>
      inTurn(id, async () => {
        if (steady() - came > times.waits) throw new Refusal("busy");
        sessions.change(work);
      }),

    /** Right before the server starts: the last look at its file, which is written again when it says nothing. */
    beforeStart: (id: string) => inTurn(id, () => mend(id)).catch((error: unknown) => once(id, error)),

    /**
     * Puts a player on the list of a server or takes them off: SQLite, file, command, check. Comes back once the game has it, or at once when the server is not up.
     * begin runs inside sessions.change, after every wait, and again when someone else changed the file meanwhile: it asks for the right, throws to refuse, and gives null when there is nothing to do.
     * Did it not work, all is as before and it throws. came: when the request did, by steady.
     */
    change(id: string, begin: () => Edit | null, came = steady()): Promise<void> {
      return inTurn(id, async () => {
        for (let tries = 1; ; tries++) {
          if (steady() - came > times.waits) throw new Refusal("busy");
          const { mark } = await follow(id);
          const begun = sessions.change(() => {
            const edit = begin();
            if (!edit) return null;
            const state = stateOf.get(id);
            if (state === "stopping") throw new Refusal("busy");
            const open = openLine(id);
            if (state === "online" && !open) throw new Refusal(line(id)?.blocked === "full" ? "busy" : "noLine");
            const before = rowOf.get(id, edit.uuid);
            adopt(id, withPlayer(whitelistOf(db, id), edit.uuid, edit.name));
            if (!open) due.add(id);
            return { edit, open, before };
          });
          if (!begun) return;
          const { edit, open, before } = begun;
          const finish = () =>
            sessions.change(() => {
              if (!isThere(id)) return;
              edit.done();
              tell(id);
            });
          let wrote: string | null = null;
          try {
            wrote = await write(id, mark).catch((error: unknown) => {
              throw error instanceof RangeError ? new Refusal("full") : error;
            });
            if (open && !(await took(id, open, edit.name ?? before?.name ?? ""))) throw new Refusal("notTaken");
            return finish();
          } catch (error) {
            if (isChanged(error) && tries < TRIES) {
              undo(id, edit.uuid, before);
              continue;
            }
            const theirs = await takeBack(id, edit.uuid, before, wrote);
            // Someone did the same in the game meanwhile, so it stands.
            if (theirs && isThere(id) && (rowOf.get(id, edit.uuid)?.name ?? null) === edit.name) return finish();
            throw isChanged(error) ? new Refusal("busy") : error;
          }
        }
      });
    },
  };
}

/** What puts this player on the list, null when they are on it under this name. For change. */
export function putOn({ db }: Pick<Parts, "db">, id: string, { uuid, name }: Player, done: () => void): Edit | null {
  return whitelistOf(db, id).some((one) => one.uuid === uuid && one.name === name) ? null : { uuid, name, done };
}

/** So long whoever was taken off can be put back, in ms. */
const BACK = 10 * 60_000;

/** For whoever has the right for players on that server. */
export function whitelist(app: FastifyInstance, parts: Parts) {
  const { db, sessions, live, log, mojang, steady, whitelist } = parts;
  type Route = { Params: { server: string; player: string }; Querystring: { back?: string } };
  /** Who was taken off a moment ago. Mojang can know someone else by that name today. */
  const off = new Map<string, Player & { at: number }>();
  const keyOf = (server: string, name: string) => `${server}/${name.toLowerCase()}`;
  const forgetOld = () => {
    for (const [key, { at }] of off) if (steady() - at > BACK) off.delete(key);
  };
  const access = { config: { access: { right: "players" } } } as const;
  const shown = (server: string, name: string) => shownPlayers(whitelistOf(db, server)).find((one) => samePlayer(one.shown, name));
  const logged = (account: Account, kind: "listed" | "unlisted", player: string, server: string) => () => log.add(account, { kind, player }, server);

  /** With ?back it is the one who was taken off under this name, never looked up. */
  app.put<Route>("/api/servers/:server/whitelist/:player", access, async (request, reply) => {
    const came = steady();
    const { server, player: typed } = request.params;
    if (!isPlayerName(typed)) throw new Refusal("invalid");
    const isOn = (sure: boolean) =>
      sessions.change(() => {
        askAgain(parts, request);
        const one = shown(server, typed);
        // Specula can have ended before an accept was through.
        if (one && sure && closeRequests(db, server, [one.uuid])) live.send({ type: "server", server: serverNow(parts, server) });
        return one !== undefined;
      });
    // Someone can have taken them off in the game just now.
    if (isOn(false)) await whitelist.look(server);
    if (isOn(true)) return reply.code(204).send();
    forgetOld();
    const player = request.query.back !== undefined ? off.get(keyOf(server, typed)) : await mojang.playerCalled(typed, request.me!.account.id);
    if (!player) throw new Refusal("unknown");
    const begin = () => {
      const { account } = askAgain(parts, request);
      return putOn(parts, server, player, () => {
        closeRequests(db, server, [player.uuid]);
        logged(account, "listed", player.name, server)();
      });
    };
    await whitelist.change(server, begin, came);
    return reply.code(204).send();
  });

  app.delete<Route>("/api/servers/:server/whitelist/:player", access, async (request, reply) => {
    const { server, player } = request.params;
    await whitelist.change(server, () => {
      const { account } = askAgain(parts, request);
      const gone = shown(server, player);
      if (!gone) return null;
      const { uuid, shown: name } = gone;
      const done = () => {
        logged(account, "unlisted", name, server)();
        forgetOld();
        off.set(keyOf(server, name), { uuid, name, at: steady() });
      };
      return { uuid, name: null, done };
    });
    return reply.code(204).send();
  });

  app.addHook("preClose", async () => whitelist.close());
}

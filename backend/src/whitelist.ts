import type { FastifyInstance } from "fastify";
import { setTimeout as sleep } from "node:timers/promises";
import type { Account } from "../../shared/contract.ts";
import { isPlayerName, isServerName, samePlayer } from "../../shared/playerName.ts";
import { askAgain } from "./auth/gate.ts";
import { createGameLists, isChanged, TRIES, type Line, type ListOptions } from "./gameLists.ts";
import { Refusal } from "./http/errors.ts";
import { nameProblem } from "./joinLinks.ts";
import { closeRequests } from "./joinRequests.ts";
import { guestsOf, planOf, savePlan } from "./maintenance.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";
import { readWhitelist, whitelistMark, writeWhitelist } from "./playerLists.ts";
import { createPlayerFinder, pageRight } from "./playerPage.ts";
import type { Rcon } from "./rcon.ts";
import { MAX_ENTRIES, serverFiles } from "./serverFiles.ts";
import { serverNow, shownPlayers, whitelistOf } from "./servers.ts";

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
/** Two lists of names as the game would say them. */
const sameNames = (a: string[], b: string[]) => {
  const said = (names: string[]) => cut(names.join(", ").toLowerCase()).sort().join();
  return said(a) === said(b);
};
const sameList = (a: Player[], b: Player[]) => {
  const names = new Map(b.map(({ uuid, name }) => [uuid, name]));
  return a.length === names.size && a.every(({ uuid, name }) => names.get(uuid) === name);
};
/** The list with this player as given. */
const withPlayer = (list: Player[], uuid: string, name: string | null) => [...list.filter((one) => one.uuid !== uuid), ...(name === null ? [] : [{ uuid, name }])];

export type Whitelist = ReturnType<typeof createWhitelist>;

/** The whitelists of all servers. Outside of maintenance the game's own file is right, SQLite follows it. During it SQLite is right, and the file holds only who may join. */
export function createWhitelist(
  { config, db, clock, steady, sessions, live, skins }: Pick<Parts, "config" | "db" | "clock" | "steady" | "sessions" | "live" | "skins">,
  line: Line,
  options?: ListOptions,
) {
  const { times, once, stateOf, isThere, openLine, inTurn, ask, isClosed, close, begin } = createGameLists({ db }, line, "Whitelist", options);
  const save = db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name");
  const drop = db.prepare("DELETE FROM whitelist WHERE server = ? AND uuid = ?");
  const rowOf = db.prepare<[string, string], { row: number; name: string }>("SELECT rowid AS row, name FROM whitelist WHERE server = ? AND uuid = ?");
  // Another server can have the number by now.
  const moveTo = db.prepare("UPDATE whitelist SET rowid = @row WHERE server = @id AND uuid = @uuid AND NOT EXISTS (SELECT 1 FROM whitelist WHERE rowid = @row)");
  const release = db.prepare("UPDATE maintenance SET holds = 0 WHERE server = ? AND since IS NULL");
  const ranOpen = db.prepare<[string], number>("SELECT 1 FROM servers WHERE id = ? AND ranWith ->> '$.game.whitelist' = 0").pluck();
  const filesOf = (id: string) => serverFiles(config.dataDir, id);

  /** The game has not read the file since it was written. */
  const due = new Set<string>();
  /** The files that said nothing at the last look. */
  const broken = new Map<string, { mark: string; until: number }>();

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

  /** Reads the file in the game and waits until its list is right. */
  async function took(open: Rcon, isRight: (names: string[]) => boolean, end = steady() + times.most) {
    const left = () => Math.max(1, end - steady());
    if ((await ask(open, "whitelist reload", left())) === null) return false;
    for (;;) {
      const names = namesIn((await ask(open, "whitelist list", left())) ?? "");
      if (names && isRight(names)) return true;
      if (steady() + times.often >= end) return false;
      await sleep(times.often, undefined, { ref: false });
    }
  }
  /** Whether the game now has this name as often as the saved list does. */
  function tookOne(id: string, open: Rcon, name: string) {
    const count = (list: string[]) => list.filter((other) => samePlayer(other, name)).length;
    // Any other name is not found in there.
    return took(open, (names) => !isServerName(name) || count(names) === count(cut(whitelistOf(db, id).map((one) => one.name).join(", "))));
  }

  /** Over the file with this mark only, else it throws "changed". */
  const write = (id: string, over: string) => writeWhitelist(filesOf(id), whitelistOf(db, id), over);
  /** Takes over what changed in the file. counts is false when that says nothing: it is missing or broken, or empty and the game does not say so too. It reads the file every time: a mod can change it and set the old time again. by: the change that asks, which closes the requests for its player by itself, once it may. */
  async function follow(id: string, by?: Edit): Promise<{ counts: boolean; mark: string }> {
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
      closeRequests(db, id, file.entries.flatMap(({ uuid, name }) => (before.has(uuid) || (uuid === by?.uuid && name === by.name) ? [] : uuid)), clock());
      tell(id);
    });
    return { counts: true, mark };
  }
  /** Writes the list of SQLite where the file says nothing, or over what Specula wrote, given by its mark. True when the file of someone else counts instead. */
  async function mend(id: string, wrote: string | null = null, by?: Edit): Promise<boolean> {
    for (let tries = 1, over = wrote; ; tries++) {
      if (over === null) {
        const { counts, mark } = await follow(id, by);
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

  /** The game goes by this list now, and has its whitelist on or off as it belongs. */
  async function obeys(id: string, open: Rcon, list: Player[], isOn: boolean) {
    const end = steady() + times.most;
    const does = async (command: string, answer: RegExp) => answer.test((await ask(open, command, Math.max(1, end - steady()))) ?? "");
    if (isOn && !(await does("whitelist on", /turned on/i))) return false;
    if (!(await took(open, (names) => sameNames(names, list.map(({ name }) => name)), end))) return false;
    // Last, so that at no moment everyone gets in.
    return isOn || !ranOpen.get(id) || does("whitelist off", /turned off/i);
  }
  /**
   * While the file is not for the whitelist it is only written, never taken over. Puts into it what belongs there now: the guests, or after maintenance the real list, and only then it counts again.
   * sure: someone waits for it, so it throws when the game does not take it. standsStill: right before a start. over: only over the file with this mark.
   */
  async function settle(id: string, { sure = false, standsStill = false, over }: { sure?: boolean; standsStill?: boolean; over?: string } = {}) {
    const isOn = planOf(db, id).since !== null;
    const list = isOn ? guestsOf(db, id) : whitelistOf(db, id);
    for (let tries = 1, mark = over; ; tries++) {
      try {
        if (mark === undefined) {
          const file = await readWhitelist(filesOf(id));
          if (file.state === "read" && sameList(file.entries, list)) break;
          mark = file.mark;
        }
        due.add(id);
        await writeWhitelist(filesOf(id), list, mark);
        break;
      } catch (error) {
        if (!isChanged(error) || over !== undefined || tries === TRIES) throw error;
        mark = undefined;
      }
    }
    // Once more when it is up: nobody knows what it did meanwhile.
    if (standsStill) due.add(id);
    const state = stateOf(id);
    if (state === "online") {
      const open = openLine(id);
      if (sure || !isOn || due.has(id)) {
        const isDone = open !== null && (await obeys(id, open, list, isOn));
        if (sure && !isDone) throw new Refusal(open ? "notTaken" : "noLine");
        if (!isDone) return;
        due.delete(id);
      }
    } else if (!standsStill && state !== "offline" && state !== "crashed") return;
    if (!isOn) sessions.change(() => release.run(id));
  }

  /** Compares one server now. Never fails. calm: not one that said nothing a moment ago and is still the same. */
  const look = (id: string, calm = false) =>
    inTurn(id, async () => {
      if (isClosed() || !isThere(id)) return;
      if (planOf(db, id).holds) return settle(id);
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
  async function takeBack(id: string, edit: Edit, was: { row: number; name: string } | undefined, wrote: string | null) {
    due.add(id);
    let theirs = false;
    try {
      undo(id, edit.uuid, was);
      theirs = await mend(id, wrote, edit);
    } catch (error) {
      once(id, error);
      // The file can still have them, and the next look would take them for someone new.
      if (!was) await takeOff(id, edit);
    }
    void look(id);
    return theirs;
  }
  /** Takes off who came on with this change and was refused after the game had them, or could not be taken back. By then the game can have written them itself, together with someone an operator put on, so the newest list counts without this one. */
  async function takeOff(id: string, edit: Edit) {
    due.add(id);
    try {
      for (let tries = 1; ; tries++) {
        const { mark } = await follow(id, edit);
        try {
          // SQLite after it, or the next try would take them for someone new. Does no try work, they stay in both.
          await writeWhitelist(filesOf(id), withPlayer(whitelistOf(db, id), edit.uuid, null), mark);
          break;
        } catch (error) {
          if (tries === TRIES) throw error;
        }
      }
      undo(id, edit.uuid, undefined);
    } catch (error) {
      once(id, error);
    }
    void look(id);
  }

  return {
    look,
    /** The line to a server that is up is back. During maintenance it hears once more that its whitelist is on. */
    again(id: string) {
      if (!planOf(db, id).holds) return;
      due.add(id);
      void look(id);
    },
    /** Compares all servers, now and every 10 seconds. */
    begin: () =>
      begin(
        (id) => look(id, true),
        // A change can have broken off before the game read it.
        (ids) => ids.forEach((id) => due.add(id)),
      ),
    close,
    /** Strangers wait for each other before they get into the line of a server, so only one of them is ever ahead of the team. */
    strangers: (id: string, work: () => Promise<void>) => inTurn(`strangers of ${id}`, work),
    /** In ms. Less than the team waits, so each has an answer before the page gives up. */
    strangersWait: (times.waits * 2) / 3,

    /** Runs work inside sessions.change while nobody is being put on this list or taken off it. came: as for change. */
    between: (id: string, work: () => void, came = steady()): Promise<void> =>
      inTurn(id, async () => {
        if (steady() - came > times.waits) throw new Refusal("busy");
        sessions.change(work);
      }),

    /** Right before the server starts: the last look at its file, which is written again when it says nothing. */
    beforeStart: (id: string) => inTurn<unknown>(id, () => (planOf(db, id).holds ? settle(id, { standsStill: true }) : mend(id))).catch((error: unknown) => once(id, error)),

    /**
     * Changes maintenance of a server: SQLite, file, commands, check. In any state but on its way up or down, and it starts and stops nothing.
     * begin runs inside sessions.change, after every wait, and can run more than once: it saves the plan with holds, throws to refuse, and gives null when there is nothing to do. What it gives runs in the change that ends it, and can still refuse.
     * Did it not work, the plan and the file are as before and it throws. came: when the request did, by steady. see: what takes asking the game, before begin.
     */
    maintain: (id: string, begin: () => (() => void) | null, came = steady(), see?: () => Promise<void>): Promise<void> =>
      inTurn(id, async () => {
        for (let tries = 1; ; tries++) {
          // After this it can take four answers of the game, and the page gives up after 30 seconds.
          if (steady() - came > times.waits - 1.5 * times.most) throw new Refusal("busy");
          const before = planOf(db, id);
          // What someone did in the game until now.
          const over = before.holds ? undefined : (await follow(id)).mark;
          await see?.();
          const done = sessions.change(() => {
            const done = begin();
            const state = stateOf(id);
            if (done && (state === "starting" || state === "stopping")) throw new Refusal("busy");
            if (done && state === "online" && !openLine(id)) throw new Refusal(line(id)?.blocked === "full" ? "busy" : "noLine");
            return done;
          });
          if (!done) return;
          try {
            await settle(id, { sure: true, over });
            return sessions.change(() => void (isThere(id) && done()));
          } catch (error) {
            // Nothing was written, so the file is still the whitelist. After any other error it can be the guests.
            const isStill = isChanged(error) && over !== undefined;
            sessions.change(() => {
              if (!isThere(id)) return;
              savePlan(db, id, { ...before, holds: !isStill });
              tell(id);
            });
            if (isStill && tries < TRIES) continue;
            // The file can be right and the whitelist switched off already.
            if (!isStill) due.add(id);
            if (!isStill) await settle(id).catch((failed: unknown) => once(id, failed));
            throw isChanged(error) ? new Refusal("busy") : error;
          }
        }
      }),

    /**
     * Puts a player on the list of a server or takes them off: SQLite, file, command, check. Comes back once the game has it, or at once when the server is not up.
     * begin runs inside sessions.change, after every wait, and again when someone else changed the file meanwhile: it asks for the right, throws to refuse, and gives null when there is nothing to do.
     * Did it not work, all is as before and it throws. During maintenance only SQLite changes, at once. came: when the request did, by steady. check: what takes reading a file, before begin and before it is done. It throws to refuse.
     */
    change(id: string, begin: () => Edit | null, came = steady(), check?: () => Promise<void>): Promise<void> {
      return inTurn(id, async () => {
        if (planOf(db, id).holds && planOf(db, id).since === null) await settle(id);
        for (let tries = 1; ; tries++) {
          if (steady() - came > times.waits) throw new Refusal("busy");
          const { holds, since } = planOf(db, id);
          if (holds) {
            await check?.();
            return sessions.change(() => {
              const edit = begin();
              if (!edit) return;
              // The game still has the guests, and could not say so now.
              if (since === null) throw new Refusal("busy");
              const next = withPlayer(whitelistOf(db, id), edit.uuid, edit.name);
              if (next.length > MAX_ENTRIES) throw new Refusal("full");
              adopt(id, next);
              edit.done();
              tell(id);
            });
          }
          const { mark } = await follow(id);
          await check?.();
          const begun = sessions.change(() => {
            const edit = begin();
            if (!edit) return null;
            const state = stateOf(id);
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
          const finish = async () => {
            await check?.();
            sessions.change(() => {
              if (!isThere(id)) return;
              edit.done();
              tell(id);
            });
          };
          let wrote: string | null = null;
          let isThrough = false;
          try {
            wrote = await write(id, mark).catch((error: unknown) => {
              throw error instanceof RangeError ? new Refusal("full") : error;
            });
            if (open && !(await tookOne(id, open, edit.name ?? before?.name ?? ""))) throw new Refusal("notTaken");
            isThrough = true;
            return await finish();
          } catch (error) {
            if (isThrough && !before) {
              await takeOff(id, edit);
              throw error;
            }
            if (isChanged(error) && tries < TRIES) {
              undo(id, edit.uuid, before);
              continue;
            }
            const theirs = await takeBack(id, edit, before, wrote);
            // Someone did the same in the game meanwhile, or the game wrote it and never answered. So it stands, but not when it is refused now.
            if (theirs && isThere(id) && (rowOf.get(id, edit.uuid)?.name ?? null) === edit.name)
              return await finish().catch(async (refused: unknown) => {
                if (!before) await takeOff(id, edit);
                throw refused;
              });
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
  const { db, clock, sessions, live, log, mojang, steady, whitelist, bans } = parts;
  type Route = { Params: { server: string; player: string }; Querystring: { back?: string; page?: string } };
  const find = createPlayerFinder(parts);
  /** Who was taken off a moment ago. Mojang can know someone else by that name today. */
  const off = new Map<string, Player & { at: number }>();
  const keyOf = (server: string, name: string) => `${server}/${name.toLowerCase()}`;
  const forgetOld = () => {
    for (const [key, { at }] of off) if (steady() - at > BACK) off.delete(key);
  };
  const access = { config: { access: { right: "players" } } } as const;
  const shown = (server: string, name: string) => shownPlayers(whitelistOf(db, server)).find((one) => samePlayer(one.shown, name));
  const logged = (account: Account, kind: "listed" | "unlisted", { uuid, name }: Player, server: string) => () => log.add(account, { kind, player: name }, server, uuid);

  /** With ?back it is the one who was taken off under this name, never looked up. With ?page the one whose page has this name, under the name they have today. */
  app.put<Route>("/api/servers/:server/whitelist/:player", access, async (request, reply) => {
    const came = steady();
    const { server, player: typed } = request.params;
    if (!isPlayerName(typed)) throw new Refusal("invalid");
    let meant: string | null = null;
    const isOn = (sure: boolean) =>
      sessions.change(() => {
        const { account } = askAgain(parts, request);
        if (request.query.page !== undefined) meant ??= find(server, typed, pageRight(account, server));
        const one = meant === null ? shown(server, typed) : whitelistOf(db, server).find(({ uuid }) => uuid === meant);
        // Specula can have ended before an accept was through.
        if (one && sure && closeRequests(db, server, [one.uuid], clock())) live.send({ type: "server", server: serverNow(parts, server) });
        return one !== undefined;
      });
    // Someone can have banned them in the game just now, or taken them off.
    if (isOn(false)) {
      await bans.read(server);
      await whitelist.look(server);
    }
    if (isOn(true)) return reply.code(204).send();
    forgetOld();
    const by = request.me!.account.id;
    const player = request.query.back !== undefined ? off.get(keyOf(server, typed)) : meant === null ? await mojang.playerCalled(typed, by) : { uuid: meant as string, name: await mojang.nameOf(meant, by) };
    if (!player) throw new Refusal("unknown");
    await bans.read(server);
    const check = () => {
      if (nameProblem(parts, { server }, player) === "refused") throw new Refusal("banned");
    };
    const begin = () => {
      askAgain(parts, request);
      check();
      return putOn(parts, server, player, () => {
        // The game can have taken seconds.
        const { account } = askAgain(parts, request);
        check();
        closeRequests(db, server, [player.uuid], clock());
        logged(account, "listed", player, server)();
      });
    };
    await whitelist.change(server, begin, came, () => bans.refuse(server, [player.uuid]));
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
        logged(account, "unlisted", { uuid, name }, server)();
        forgetOld();
        off.set(keyOf(server, name), { uuid, name, at: steady() });
      };
      return { uuid, name: null, done };
    });
    return reply.code(204).send();
  });

  app.addHook("preClose", async () => whitelist.close());
}

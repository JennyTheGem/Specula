import type { FastifyInstance } from "fastify";
import { setTimeout as sleep } from "node:timers/promises";
import { playerCommand } from "../../shared/commandText.ts";
import type { Account } from "../../shared/contract.ts";
import { isServerName, MAX_REASON, samePlayer } from "../../shared/playerName.ts";
import type { ServerState } from "../../shared/server.ts";
import { plain } from "../../shared/text.ts";
import { askAgain } from "./auth/gate.ts";
import { object } from "./bot/state.ts";
import { createGameLists, type ListOptions } from "./gameLists.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { readPlayerList, type Listed } from "./playerList.ts";
import { shownPlaying } from "./whoPlays.ts";

/** What the game says when nobody plays under that name, the others up to 1.12. */
const NOBODY = /^(?:No player was found|That player cannot be found|Player '.*' cannot be found)/;
/** So many run at once on each server. The line takes 20 commands, and the console and the bans need it too. */
const AT_ONCE = 4;

export type Kicks = ReturnType<typeof createKicks>;

/** Throws players out of the game. Its command takes a name, so who that is comes from the game right before, and whether they left is asked by id. */
export function createKicks({ db, steady, sessions, log, control }: Pick<Parts, "db" | "steady" | "sessions" | "log" | "control">, options?: ListOptions) {
  const { times, stateOf, openLine, inTurn, ask, isClosed, close } = createGameLists({ db }, control.ownLine, "Kicks", options);
  const saved = db.prepare<[string], { state: ServerState; online: string | null }>("SELECT state, online FROM servers WHERE id = ?");

  const running = new Map<string, number>();
  async function oneOfFew<T>(id: string, work: () => Promise<T>): Promise<T> {
    const others = running.get(id) ?? 0;
    if (others >= AT_ONCE) throw new Refusal("busy");
    running.set(id, others + 1);
    try {
      return await work();
    } finally {
      const left = running.get(id)! - 1;
      if (left) running.set(id, left);
      else running.delete(id);
    }
  }

  /** Inside a change. */
  const note = (id: string, listed: Listed[] | null) => void (listed && stateOf(id) === "online" && control.plays(id, listed));

  /** Comes back once they are out. by runs inside sessions.change, after every wait, and throws when it may not be. done runs in the change that ends it. */
  function kick<By>(id: string, typed: string, reason: string, by: () => By, came: number, done: (by: By, player: Listed) => void): Promise<void> {
    // The page gives up after 30 seconds.
    const last = came + times.waits + 2.5 * times.most;
    const send = (command: string, end = last) => {
      const open = openLine(id);
      return open && ask(open, command, Math.max(times.often, Math.min(times.most, end - steady())));
    };
    const begin = () => {
      const account = by();
      const state = stateOf(id);
      if (state === "starting" || state === "stopping") throw new Refusal("busy");
      if (state !== "online") throw new Refusal("offline");
      if (!openLine(id)) throw new Refusal(control.ownLine(id)?.blocked === "full" ? "busy" : "noLine");
      return account;
    };

    // Only for the same player, so that one the game is slow with holds up nobody else.
    return inTurn(`${id}/${typed.toLowerCase()}`, () => oneOfFew(id, async () => {
      if (steady() - came > times.waits) throw new Refusal("busy");
      sessions.change(begin);
      const answer = await send("list uuids");
      sessions.change(() => note(id, readPlayerList(answer ?? "")));
      const { account, player } = sessions.change(() => {
        const account = begin();
        // What was just noted. Did it answer in words that cannot be read, who it named last counts.
        const all = shownPlaying(saved.get(id)!);
        if (answer === null || !all) throw new Refusal("notTaken");
        const [player, other] = all.filter(({ name }) => samePlayer(name, typed));
        if (!player) throw new Refusal("offline");
        // Without Mojang Alex and alex can both play, and the game takes either for the name.
        if (other) throw new Refusal("notTaken");
        return { account, player };
      });

      const said = (await send(playerCommand("kick", player.name, "server", reason))) ?? "";
      // Their team can stand before the name.
      const isKicked = said.startsWith("Kicked ");
      const end = Math.min(last, steady() + times.most);
      for (let seen: Listed[] | null = null; ; ) {
        const now = readPlayerList((await send("list uuids", end)) ?? "");
        seen = now ?? seen;
        const isGone = now !== null && !now.some(({ uuid }) => uuid === player.uuid);
        // They can be back already.
        if (isKicked || (isGone && !NOBODY.test(said))) {
          return sessions.change(() => {
            note(id, now);
            if (stateOf(id) !== undefined) done(account, player);
          });
        }
        const isOver = steady() + times.often >= end || isClosed();
        if (!isGone && !isOver) {
          await sleep(times.often, undefined, { ref: false });
          continue;
        }
        sessions.change(() => note(id, seen));
        // Without any answer it can still run.
        throw new Refusal(isGone ? "offline" : seen ? "notTaken" : "noAnswer");
      }
    }));
  }

  return {
    close,
    /** Throws one out and writes it into the log. by says who wants it and throws when they may not. came: when the request did, by steady. */
    change: (id: string, typed: string, reason: string, by: () => Account, came = steady()) => kick(id, typed, reason, by, came, (account, { name, uuid }) => log.add(account, { kind: "kicked", player: name, reason }, id, uuid)),
    /** The same without an entry, for whoever writes one for several. done runs in the change that ends it. */
    quiet: (id: string, name: string, reason: string, by: () => unknown, done: () => void, came: number) => kick(id, name, reason, by, came, done),
    /** Asks who plays now. Never fails. */
    async see(id: string) {
      const open = openLine(id);
      const listed = open && readPlayerList((await ask(open, "list uuids")) ?? "");
      sessions.change(() => note(id, listed));
    },
  };
}

const KICK = { bodyLimit: 8192, schema: { body: object({ reason: { type: "string" } }) } };

/** For whoever has the right for players on that server. */
export function kicks(app: FastifyInstance, parts: Parts) {
  app.post<{ Params: { server: string; player: string }; Body: { reason: string } }>("/api/servers/:server/players/:player/kick", { config: { access: { right: "players" } }, ...KICK }, async (request, reply) => {
    const came = parts.steady();
    const { server, player } = request.params;
    if (!isServerName(player)) throw new Refusal("invalid");
    await parts.kicks.change(server, player, plain(request.body.reason, MAX_REASON), () => askAgain(parts, request).account, came);
    return reply.code(204).send();
  });

  app.addHook("preClose", async () => parts.kicks.close());
}

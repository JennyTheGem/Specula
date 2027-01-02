import type { FastifyInstance } from "fastify";
import { setTimeout as sleep } from "node:timers/promises";
import { playerCommand } from "../../shared/commandText.ts";
import { compareVersions } from "../../shared/minecraftVersions.ts";
import { isServerName, samePlayer } from "../../shared/playerName.ts";
import { askAgain } from "./auth/gate.ts";
import { createGameLists, isChanged, TRIES, within, type Line, type ListOptions } from "./gameLists.ts";
import { Refusal } from "./http/errors.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";
import { operatorsMark, readKnownNames, readOperators, writeOperators, type Operator } from "./playerLists.ts";
import type { Rcon } from "./rcon.ts";
import { serverFiles } from "./serverFiles.ts";
import { OP_LEVEL } from "./serverProperties.ts";
import { operatorsOf, serverNow, shownPlayers } from "./servers.ts";
import { shownPlaying } from "./whoPlays.ts";

/** One player who is no operator any more. by: the account whose lookups count. done runs in the change that ends it, only when it worked. */
export type Deop = Player & { by: string; done(): void };

/** The game did nothing. */
const REFUSED = /^(?:Nothing changed|That player does not exist|Could not de-op )/;

export type Operators = ReturnType<typeof createOperators>;

/**
 * Who is operator on each server. The game's own file is right, SQLite follows it.
 * While the server runs only commands count, it never reads the file again. They take a name, which the game looks up in its own list, up to a month old, and then at Mojang. So a name goes out only when it is not someone else's there, and the file is asked by id afterwards.
 * Minecraft 1.12 looks a deop up among its operators, by the name they have in the file.
 */
export function createOperators({ config, db, clock, steady, sessions, live, skins, mojang }: Pick<Parts, "config" | "db" | "clock" | "steady" | "sessions" | "live" | "skins" | "mojang">, line: Line, options?: ListOptions) {
  const { times, say, once, stateOf, isThere, openLine, inTurn, ask, isClosed, close, begin } = createGameLists({ db }, line, "Operators", options);
  const save = db.prepare("INSERT INTO operators (server, uuid, name) VALUES (?, ?, ?)");
  const clear = db.prepare("DELETE FROM operators WHERE server = ?");
  const drop = db.prepare("DELETE FROM operators WHERE server = ? AND uuid = ?");
  const running = db.prepare<[string], Parameters<typeof shownPlaying>[0] & { version: string }>("SELECT state, online, coalesce(ranWith ->> 'version', version) AS version FROM servers WHERE id = ?");
  const filesOf = (id: string) => serverFiles(config.dataDir, id);
  /** The files that said nothing at the last look. */
  const broken = new Map<string, { mark: string; until: number }>();

  /** Takes over what is in the file. One that is missing or broken says nothing, so the last list stays. */
  async function follow(id: string) {
    const file = await readOperators(filesOf(id));
    if (file.state === "broken") broken.set(id, { mark: file.mark, until: steady() + times.broken });
    else broken.delete(id);
    sessions.change(() => {
      if (!isThere(id)) return;
      const before = operatorsOf(db, id);
      if (file.state !== "read") {
        // A new server has none before its first start.
        if (file.state === "broken" || before.length) once(id, `the list is ${file.state}. What Specula read last stays on the page.`);
        return;
      }
      const now = new Map(file.entries.map(({ uuid, name }) => [uuid, name]));
      if (before.length === now.size && before.every(({ uuid, name }) => now.get(uuid) === name)) return;
      clear.run(id);
      for (const [uuid, name] of now) save.run(id, uuid, name);
      for (const { uuid } of before) if (!now.delete(uuid)) skins.left(uuid);
      for (const uuid of now.keys()) skins.seen(uuid);
      live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
    });
    return file;
  }

  /** Reads one server's list now. Never fails. calm: not one that said nothing a moment ago and is still the same. */
  const look = (id: string, calm = false) =>
    inTurn(id, async () => {
      if (isClosed() || !isThere(id)) return;
      const last = calm ? broken.get(id) : undefined;
      if (last && steady() < last.until && (await operatorsMark(filesOf(id))) === last.mark) return;
      await follow(id);
    }).catch((error: unknown) => once(id, error));

  /** By id, null while the file says nothing. */
  async function entriesOf(id: string): Promise<Map<string, Operator> | null> {
    const file = await readOperators(filesOf(id));
    return file.state === "read" ? new Map(file.entries.map((entry) => [entry.uuid, entry])) : null;
  }

  /** The game took this name for someone else, who was operator too. The same name finds them again, but not in 1.12. Never with more rights than they had. */
  async function giveBack(id: string, open: Rcon, name: string, lost: Operator[], isOld: boolean) {
    const who = lost.map((one) => (isServerName(one.name) ? one.name : one.uuid)).join(", ");
    if (!isOld && lost.every(({ level }) => level >= OP_LEVEL)) await ask(open, playerCommand("op", name, "server"));
    const now = await entriesOf(id);
    const isBack = lost.every(({ uuid }) => now?.has(uuid));
    say(`Operators of ${id}: the server took ${name} for someone else, so ${who} lost operator. ${isBack ? `Specula gave it back, with level ${OP_LEVEL}.` : "Give it back with /op in the console."}`);
  }

  /** The change itself while the server runs. start as in change, again right before each command. False when someone else was faster. */
  async function inGame(id: string, { uuid, name, by: account }: Deop, start: () => { open: Rcon | null } | null, last: number): Promise<boolean> {
    const isOld = compareVersions(running.get(id)!.version, "1.13") < 0;
    const plays = () => shownPlaying(running.get(id)!) ?? [];
    let today: string | null = null;
    const inFile = async () => name;
    const names = isOld ? [inFile] : [
      // The game knows who came in by that name.
      async () => plays().find((one) => one.uuid === uuid)?.name,
      async () => (today = await within(Math.min(times.most / 2, last - steady()), mojang.nameOf(uuid, account))),
      inFile,
    ];
    const tried = new Set<string>();
    for (const [i, next] of names.entries()) {
      const called = await next();
      if (!called || !isServerName(called) || tried.has(called.toLowerCase()) || last - steady() < times.often) continue;
      const before = await entriesOf(id);
      // Without it nobody could tell whom the game took.
      if (!before) break;
      if (!before.has(uuid)) return false;
      const holder = isOld ? uuid : (await readKnownNames(filesOf(id), clock())).get(called.toLowerCase());
      const isAnothers = (all: Iterable<Player>) => [...all].some((one) => one.uuid !== uuid && samePlayer(one.name, called));
      // Without Mojang Alex and alex can both play.
      if (isAnothers(isOld ? before.values() : plays())) continue;
      // The game's list on disk can be older than who plays, so against that name only another operator counts.
      if (holder !== undefined && holder !== uuid && (i > 0 || before.has(holder))) continue;
      // The name in the file can be old: it counts only when Mojang knows no newer one and no other operator has it.
      if (holder === undefined && i === 2 && (today !== null || isAnothers(before.values()))) continue;
      tried.add(called.toLowerCase());

      const begun = sessions.change(start);
      if (!begun) return false;
      const { open } = begun;
      // It stopped meanwhile.
      if (!open) throw new Refusal("busy");
      const end = Math.min(last, steady() + times.most);
      const answer = (await ask(open, playerCommand("deop", called, "server"), end - steady())) ?? "";
      for (;;) {
        const now = await entriesOf(id);
        if (now && !now.has(uuid)) return !REFUSED.test(answer);
        const lost = now && /^(?:Made|De-opped) /.test(answer) ? [...before.values()].filter((one) => !now.has(one.uuid)) : [];
        if (lost.length) await giveBack(id, open, called, lost, isOld);
        if (lost.length || REFUSED.test(answer)) break;
        // It can still run, so no other name goes out.
        if (steady() + times.often >= end || isClosed()) throw new Refusal("notTaken");
        await sleep(times.often, undefined, { ref: false });
      }
    }
    throw new Refusal("notTaken");
  }

  return {
    look,
    /** Reads the lists of all servers, now and every 10 seconds. */
    begin: () => begin((id) => look(id, true)),
    close,

    /**
     * Takes operator away from a player. Comes back once the game's file says so. Not while the server starts or stops: nobody knows whether it has read the file.
     * begin runs inside sessions.change, after every wait, and can run more than once: it asks for the right, throws to refuse, and gives null when there is nothing to do. came: when the request did, by steady.
     */
    change(id: string, begin: () => Deop | null, came = steady()): Promise<void> {
      const start = () => {
        const edit = begin();
        if (!edit) return null;
        const state = stateOf(id);
        if (state === "starting" || state === "stopping") throw new Refusal("busy");
        const open = openLine(id);
        if (state === "online" && !open) throw new Refusal(line(id)?.blocked === "full" ? "busy" : "noLine");
        return { edit, open };
      };
      const finish = ({ uuid, done }: Deop) =>
        sessions.change(() => {
          if (!isThere(id)) return;
          drop.run(id, uuid);
          skins.left(uuid);
          done();
          live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
        });
      return inTurn(id, async () => {
        for (let tries = 1; ; tries++) {
          if (steady() - came > times.waits) throw new Refusal("busy");
          const file = await follow(id);
          const begun = sessions.change(start);
          if (!begun) return;
          const { edit, open } = begun;
          // The page gives up after 30 seconds, and giving back takes a while too.
          if (open) return (await inGame(id, edit, start, came + times.waits + 1.5 * times.most)) ? finish(edit) : void (await follow(id));
          if (file.state === "broken") throw new Refusal("notTaken");
          try {
            // Without a file nobody is one after the next start.
            if (file.state === "read") await writeOperators(filesOf(id), file.entries.filter(({ uuid }) => uuid !== edit.uuid), file.mark);
            return finish(edit);
          } catch (error) {
            if (!isChanged(error)) throw error;
            if (tries === TRIES) throw new Refusal("busy");
          }
        }
      }).catch((error: unknown) => {
        void look(id);
        throw error;
      });
    },
  };
}

/** For whoever manages that server. */
export function operators(app: FastifyInstance, parts: Parts) {
  const { db, log, steady, operators } = parts;
  app.delete<{ Params: { server: string; player: string } }>("/api/servers/:server/operators/:player", { config: { access: { right: "manage" } } }, async (request, reply) => {
    const came = steady();
    const { server, player: typed } = request.params;
    const find = (called: string) => {
      const all = operatorsOf(db, server);
      const shown = shownPlayers(all);
      const at = shown.findIndex((one) => samePlayer(one.shown, called) || samePlayer(one.uuid, called));
      return at < 0 ? null : { ...all[at], player: shown[at].shown };
    };
    // Now: once this one is gone the name can be another operator's.
    const meant = find(typed)?.uuid ?? typed;
    const begin = () => {
      const { account } = askAgain(parts, request);
      const found = find(meant);
      if (!found) return null;
      const { player, ...operator } = found;
      return { ...operator, by: account.id, done: () => log.add(account, { kind: "deopped", player }, server, operator.uuid) };
    };
    await operators.change(server, begin, came);
    return reply.code(204).send();
  });

  app.addHook("preClose", async () => parts.operators.close());
}

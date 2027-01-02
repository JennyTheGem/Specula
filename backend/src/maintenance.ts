import type { FastifyInstance } from "fastify";
import type { Account } from "../../shared/contract.ts";
import { checkPlan, MAX_PLAYERS, mayJoin, standardMessage, type Maintenance as Shown, type MaintenancePlan } from "../../shared/maintenance.ts";
import { isPlayerName, samePlayer } from "../../shared/playerName.ts";
import type { ServerState } from "../../shared/server.ts";
import { askAgain } from "./auth/gate.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";
import { bansOf, operatorsOf, serverNow, shownPlayers } from "./servers.ts";
import { readSettings } from "./settings.ts";
import { shownPlaying, type Playing } from "./whoPlays.ts";

/** since: null while it is off. The rest stays for the next time. holds: whitelist.json is for the guests, so it says nothing about the whitelist. It goes only once the real one is back in there. */
export type Plan = { since: number | null; message: string; players: Player[]; holds: boolean };

export function planOf(db: Db, server: string): Plan {
  const row = db.prepare<[string], { since: number | null; message: string; players: string; holds: number }>("SELECT since, message, players, holds FROM maintenance WHERE server = ?").get(server);
  if (!row) return { since: null, message: "", players: [], holds: false };
  const today = db.prepare<[string, string], string>("SELECT name FROM seenPlayers WHERE server = ? AND uuid = ?").pluck();
  const players = (JSON.parse(row.players) as Player[]).map(({ uuid, name }) => {
    const now = today.get(server, uuid);
    return { uuid, name: isPlayerName(now) ? now! : name };
  });
  return { ...row, players, holds: row.holds === 1 };
}
/** Inside a change. */
export const savePlan = (db: Db, server: string, { since, message, players, holds }: Plan) =>
  void db
    .prepare("INSERT INTO maintenance (server, since, message, players, holds) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET since = excluded.since, message = excluded.message, players = excluded.players, holds = excluded.holds")
    .run(server, since, message, JSON.stringify(players), Number(holds));

/** Who may join is different from now on. Whoever plays already can stay until they leave. Inside a change, while it is on. */
export const rulesChanged = (db: Db, server: string, at: number) => void db.prepare("UPDATE maintenance SET ruledAt = ? WHERE server = ? AND since IS NOT NULL").run(at, server);

/** The owners and the admins of all servers, as far as they have a Minecraft name. */
const adminsOf = (db: Db) =>
  db.prepare<[], Player>("SELECT minecraftUuid AS uuid, minecraftName AS name FROM accounts WHERE minecraftUuid IS NOT NULL AND (admin = 1 OR coOwner = 1 OR id IN (SELECT account FROM owner)) ORDER BY minecraftName").all();

/** Who stands in whitelist.json during maintenance. Operators pass without it, and a ban wins in the game by itself. */
export function guestsOf(db: Db, server: string): Player[] {
  const admins = readSettings(db, server).maintenance.admins ? adminsOf(db) : [];
  return [...new Map([...admins, ...planOf(db, server).players].map((one) => [one.uuid, one])).values()];
}

/** The shared rule, asked by id: names change. */
export function whoMayJoin(db: Db, server: string) {
  const ids = (players: Player[]) => players.map(({ uuid }) => uuid);
  const rules = { players: ids(planOf(db, server).players), always: readSettings(db, server).maintenance, operators: ids(operatorsOf(db, server)), admins: ids(adminsOf(db)) };
  const banned = bansOf(db, server).map(({ uuid }) => ({ player: uuid }));
  return ({ uuid }: Player) => mayJoin(rules, banned, uuid);
}

const playingOn = (db: Db, server: string) =>
  shownPlaying(db.prepare<[string], { state: ServerState; online: string | null }>("SELECT state, online FROM servers WHERE id = ? AND removedAt IS NULL").get(server) ?? { state: "offline", online: null }) ?? [];

/** No setting says yet what language a server speaks. */
const LANGUAGE = "en";
/** One less than a server allows, so the team can still kick someone meanwhile. */
const AT_ONCE = 3;
/** In ms, until the same player is thrown out again. */
const PAUSE = 5000;

export type Maintenance = ReturnType<typeof createMaintenance>;

/** Turns maintenance on and off. whitelist.ts does what the game and its file need for it. */
export function createMaintenance({ db, clock, steady, live, log, whitelist, kicks, config }: Pick<Parts, "db" | "clock" | "steady" | "live" | "log" | "whitelist" | "kicks" | "config">) {
  /** Who was thrown out a moment ago, by server and id, and until when they are left alone. */
  const thrown = new Map<string, number>();
  /** The servers where start throws out everyone who may not stay, and counts them. */
  const closing = new Set<string>();
  const textOf = (id: string) => planOf(db, id).message || standardMessage(LANGUAGE);

  /** For the maintenance that began at since. One who cannot be kicked stays, and maintenance too. by runs before each kick and throws when it may not be. done runs in the change that ends one. */
  async function throwOut(id: string, players: Playing[], since: number, by: () => unknown = () => {}, done = () => {}, came = steady()) {
    const left = [...players];
    const work = async () => {
      for (let one = left.shift(); one; one = left.shift()) {
        const player = one;
        const check = () => {
          by();
          // Over by now, or someone picked them.
          if (planOf(db, id).since !== since || whoMayJoin(db, id)(player)) throw new Refusal("gone");
        };
        await kicks.quiet(id, player.name, textOf(id), check, done, came).catch(() => {});
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  }

  return {
    /**
     * Turns it on, or changes it when it is on. What is left out of changes stays. Comes back once the game has it, or at once when the server is off.
     * by runs inside sessions.change, after every wait: it says who wants it and throws when they may not. came: when the request did, by steady.
     */
    async start(id: string, changes: Partial<Pick<Plan, "players" | "message">>, kick: boolean, by: () => Account, came = steady()) {
      if (kick) closing.add(id);
      try {
        let since = 0;
        let who: Account | undefined;
        let entry: number | null = null;
        let out = 0;
        await whitelist.maintain(
          id,
          () => {
            by();
            const before = planOf(db, id);
            const first = before.since === null;
            const next = { ...before, ...changes, since: before.since ?? clock(), holds: true };
            const others = JSON.stringify(next.players) !== JSON.stringify(before.players);
            const changed = others || next.message !== before.message;
            since = next.since;
            savePlan(db, id, next);
            if (first || others) rulesChanged(db, id, clock());
            return () => {
              who = by();
              if (first) live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
              if (changed) live.send({ type: "settings", serverId: id });
              // Before the kicks: they take a while, and Specula can end or someone else turn it off.
              if (first || changed) entry = log.add(who, { kind: first ? "maintenanceOn" : "maintenanceChanged", kicked: 0 }, id);
            };
          },
          came,
          // Whoever plays already counts as there before.
          () => kicks.see(id),
        );
        if (!kick || !who) return;
        // Someone can have joined right before it closed.
        await kicks.see(id);
        const may = whoMayJoin(db, id);
        const counted = () => {
          out++;
          if (entry === null) entry = log.add(who!, { kind: "maintenanceChanged", kicked: out }, id);
          else log.kicked(entry, out);
        };
        await throwOut(id, playingOn(db, id).filter((one) => !may(one)), since, by, counted, came);
      } finally {
        if (kick) closing.delete(id);
      }
    },

    /** Turns it off: the real whitelist is back, as it is by now. */
    end: (id: string, by: () => Account, came = steady()) =>
      whitelist.maintain(
        id,
        () => {
          by();
          const before = planOf(db, id);
          if (before.since === null) return null;
          savePlan(db, id, { ...before, since: null, holds: true });
          return () => {
            log.add(by(), { kind: "maintenanceOff" }, id);
            live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
          };
        },
        came,
      ),

    /** After each list of who plays. Operators pass every whitelist, so one who came since the rules are as they are and may not is thrown out again. */
    joined(id: string) {
      const { since } = planOf(db, id);
      if (since === null || closing.has(id)) return;
      const ruledAt = db.prepare<[string], number>("SELECT ruledAt FROM maintenance WHERE server = ?").pluck().get(id)!;
      const now = steady();
      for (const [key, until] of thrown) if (until <= now) thrown.delete(key);
      const operators = new Set(operatorsOf(db, id).map(({ uuid }) => uuid));
      const may = whoMayJoin(db, id);
      const wrong = playingOn(db, id).filter((one) => one.joinedAt > ruledAt && operators.has(one.uuid) && !may(one) && !thrown.has(`${id}/${one.uuid}`));
      for (const { uuid } of wrong) thrown.set(`${id}/${uuid}`, now + PAUSE);
      if (wrong.length) void throwOut(id, wrong, since);
    },
  };
}

/** Who had this name last here, when only one can be meant: whoever has another one by now is not. */
function knownAs(db: Db, server: string, name: string): Player | null {
  const lists = ["whitelist", "seenPlayers", "operators", "bans", "discordNames"].map((table) => `SELECT uuid, name FROM ${table} WHERE server = @server AND name = @name COLLATE NOCASE`).join(" UNION ALL ");
  const found = db
    .prepare<[object], Player>(`SELECT uuid, max(name) AS name FROM (${lists}) AS one WHERE NOT EXISTS (SELECT 1 FROM seenPlayers WHERE server = @server AND uuid = one.uuid AND name <> @name COLLATE NOCASE) GROUP BY uuid`)
    .all({ server, name });
  return found.length === 1 ? found[0] : null;
}

const BODY = {
  bodyLimit: 8192,
  schema: { body: { type: "object", additionalProperties: false, required: ["kick"], properties: { players: { type: "array", maxItems: MAX_PLAYERS, items: { type: "string" } }, message: { type: "string" }, kick: { type: "boolean" } } } },
};
/** So long a name that was looked up is known, in ms: with many new ones the limit ends a save halfway, and the next one goes on from there. */
const KNOWN = 10 * 60_000;

/** For whoever manages that server. */
export function maintenance(app: FastifyInstance, parts: Parts) {
  const { db, steady, mojang, maintenance } = parts;
  const ADDRESS = "/api/servers/:server/maintenance";
  type Route = { Params: { server: string }; Body: Partial<MaintenancePlan> & { kick: boolean } };
  const access = { config: { access: { right: "manage" } } } as const;
  const looked = new Map<string, Player & { at: number }>();

  /** The player behind each name. Throws when one of them is nobody's, and says which. */
  async function playersCalled(server: string, names: string[], by: string): Promise<Player[]> {
    for (const [key, { at }] of looked) if (steady() - at > KNOWN) looked.delete(key);
    const find = (name: string) => planOf(db, server).players.find((one) => samePlayer(one.name, name)) ?? knownAs(db, server, name) ?? looked.get(name.toLowerCase());
    // Kept from here on: they can leave the lists while the others are looked up.
    const found = new Map(names.map((name) => [name, find(name)]));
    const answers = await Promise.allSettled(
      names
        .filter((name) => !found.get(name))
        .map(async (name) => {
          const player = await mojang.playerCalled(name, by).catch((error: unknown) => {
            throw error instanceof Refusal && error.code === "noSuchPlayer" ? new Refusal(error.code, undefined, name) : error;
          });
          found.set(name, player);
          looked.set(name.toLowerCase(), { ...player, at: steady() });
        }),
    );
    const failed = answers.flatMap((one) => (one.status === "rejected" ? [one.reason as unknown] : []));
    if (failed.length) throw failed.find((error) => error instanceof Refusal && error.player) ?? failed[0];
    return [...new Map(names.map((name) => found.get(name)!).map(({ uuid, name }) => [uuid, { uuid, name }])).values()];
  }

  app.get<Route>(ADDRESS, access, async ({ params: { server } }): Promise<Shown> => {
    const { players, message } = planOf(db, server);
    const names = (list: Player[]) => list.map(({ name }) => name);
    return { players: names(players), message, always: readSettings(db, server).maintenance, operators: shownPlayers(operatorsOf(db, server)).map(({ shown }) => shown), admins: names(adminsOf(db)), language: LANGUAGE };
  });

  app.put<Route>(ADDRESS, { ...access, ...BODY }, async (request, reply) => {
    const came = steady();
    const { params: { server }, body } = request;
    let plan: MaintenancePlan;
    try {
      plan = checkPlan({ players: body.players ?? [], message: body.message ?? "" });
    } catch {
      throw new Refusal("invalid");
    }
    const players = body.players && (await playersCalled(server, plan.players, request.me!.account.id));
    await maintenance.start(server, { ...(players && { players }), ...(body.message !== undefined && { message: plan.message }) }, body.kick, () => askAgain(parts, request).account, came);
    return reply.code(204).send();
  });

  app.delete<Route>(ADDRESS, access, async (request, reply) => {
    await maintenance.end(request.params.server, () => askAgain(parts, request).account);
    return reply.code(204).send();
  });
}

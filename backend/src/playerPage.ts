import type { FastifyInstance } from "fastify";
import { can, type Right } from "../../shared/access.ts";
import { KEEP_DAYS, type ActivityKind } from "../../shared/activity.ts";
import { isServerName, samePlayer } from "../../shared/playerName.ts";
import type { PlayerInfo, PlayerMark } from "../../shared/playerPage.ts";
import type { ServerState } from "../../shared/server.ts";
import { askAgain, type Me } from "./auth/gate.ts";
import type { Parts } from "./parts.ts";
import { timeZoneHere } from "./playHours.ts";
import { createPlayerStats, type PlayerStats } from "./playerStats.ts";
import { serverFiles } from "./serverFiles.ts";
import { lastDays, type Visit } from "./visits.ts";
import { shownPlaying } from "./whoPlays.ts";

const MARKS = 50;
const KEPT = KEEP_DAYS * 86_400_000;
/** What their page tells from the activity log. */
const TOLD = ["kicked", "banned", "unbanned", "banEnded", "listed", "unlisted", "accepted", "joinedByLink"] as const satisfies ActivityKind[];
type Entry = { at: number; kind: (typeof TOLD)[number]; by: string; details: { player: string; reason: string; lasts?: number; account: string } };
type Known = Pick<Parts, "db" | "clock">;

function createPlaying({ db }: Known) {
  const there = db.prepare<[string], { state: ServerState; online: string | null }>("SELECT state, online FROM servers WHERE id = ? AND removedAt IS NULL");
  /** Undefined without the server. */
  return (server: string) => {
    const row = there.get(server);
    return row && (shownPlaying(row) ?? []);
  };
}

/** What an account gets on the pages of a server. */
export const pageRight = (account: Me["account"], server: string): Right => (["manage", "players"] as const).find((right) => can(account, server, right)) ?? "answer";

/** Says whom a name means on a server, by id: who plays, then who asks to join. With the right for players also anyone else who is known there, and an operator for whoever manages it. Without it all of those are the same null, by the same steps. */
export function createPlayerFinder(known: Known) {
  const { db, clock } = known;
  const playing = createPlaying(known);
  const find = (sql: string) => db.prepare<{ server: string; name: string; since: number }, string>(sql).pluck();
  const asks = find("SELECT uuid FROM joinRequests WHERE server = @server AND name = @name COLLATE NOCASE ORDER BY id DESC");
  const others = [
    find("SELECT uuid FROM seenPlayers WHERE server = @server AND name = @name COLLATE NOCASE ORDER BY lastSeen DESC"),
    // A name that is none shows as its id in these two. Without the plus SQLite would read the whole list.
    find("SELECT uuid FROM whitelist WHERE +server = @server AND (name = @name OR uuid = lower(@name)) ORDER BY rowid DESC"),
    find("SELECT uuid FROM bans WHERE +server = @server AND (name = @name OR uuid = lower(@name)) ORDER BY created DESC, rowid DESC"),
    find("SELECT player FROM activity WHERE server = @server AND kind IN ('kicked', 'banned') AND player IS NOT NULL AND at >= @since AND details ->> '$.player' = @name COLLATE NOCASE ORDER BY id DESC"),
    find("SELECT uuid FROM discordNames WHERE server = @server AND name = @name COLLATE NOCASE ORDER BY rowid DESC"),
    find("SELECT uuid FROM seenPlayers WHERE server = @server AND nameBefore = @name COLLATE NOCASE ORDER BY lastSeen DESC"),
  ];
  const operator = find("SELECT uuid FROM operators WHERE +server = @server AND (name = @name OR uuid = lower(@name))");
  return (server: string, name: string, right: Right): string | null => {
    const online = playing(server);
    if (!online) return null;
    // Without Mojang Alex and alex can both play.
    const here = online.filter((one) => samePlayer(one.name, name)).sort((a, b) => Number(b.name === name) - Number(a.name === name))[0];
    const asked = { server, name, since: clock() - KEPT };
    const uuid = here?.uuid ?? asks.get(asked);
    if (uuid !== undefined || right === "answer") return uuid ?? null;
    for (const other of right === "manage" ? [...others, operator] : others) {
      const uuid = other.get(asked);
      if (uuid !== undefined) return uuid;
    }
    return null;
  };
}

/** Since when they are on the whitelist. The newest entry comes first. */
function listedOf(entries: Entry[]): PlayerInfo["listed"] {
  // A ban without an end takes them off too.
  const last = entries.find(({ kind, details }) => ["listed", "accepted", "joinedByLink", "unlisted"].includes(kind) || (kind === "banned" && details.lasts === undefined));
  if (!last || last.kind === "unlisted" || last.kind === "banned") return null;
  return last.kind === "joinedByLink" ? { at: last.at, by: last.details.account, link: true } : { at: last.at, by: last.by };
}

/** The newest entry comes first. ban: the one that runs, created is its time in the game's file, or null when Specula certainly made it. */
function marksOf(entries: Entry[], ban: { until: number | null; created: number | null } | undefined): PlayerMark[] {
  let lifted: PlayerMark["lifted"] = null;
  let runs = ban;
  return entries.flatMap(({ at, kind, by, details: { reason } }): PlayerMark[] => {
    if (kind === "kicked") return [{ action: "kick", at, by, reason }];
    if (kind === "unbanned" || kind === "banEnded") lifted = { at, by: kind === "banEnded" ? null : by };
    if (kind !== "banned") return [];
    // Lifted in the game, or another ban took its place: nobody wrote down when it ended.
    const end = lifted ? { lifted } : runs && (runs.created ?? 0) <= at ? { until: runs.until, lifted: null } : {};
    lifted = null;
    runs = undefined;
    return [{ action: "ban", at, by, reason, ...end }];
  }).slice(0, MARKS);
}

/** What a player's page shows, null when nothing is known. */
function createPlayerPage(known: Known, find: ReturnType<typeof createPlayerFinder>) {
  const { db, clock } = known;
  const playing = createPlaying(known);
  const one = <T>(sql: string) => db.prepare<[string, string], T>(sql);
  const asksOf = one<{ name: string; discord: string | null }>("SELECT name, discordName AS discord FROM joinRequests WHERE server = ? AND uuid = ? ORDER BY id DESC");
  const seenOf = one<{ name: string; firstSeen: number; lastSeen: number; oldVisits: number; oldPlaytime: number }>("SELECT name, firstSeen, lastSeen, oldVisits, oldPlaytime FROM seenPlayers WHERE server = ? AND uuid = ?");
  const visitsOf = one<Visit>("SELECT since, until FROM visits WHERE server = ? AND uuid = ?");
  const listOf = one<{ name: string }>("SELECT name FROM whitelist WHERE server = ? AND uuid = ?");
  const banOf = one<{ name: string; until: number | null; created: number | null }>("SELECT name, coalesce(until, expires) AS until, iif(until IS NULL, created, NULL) AS created FROM bans WHERE server = ? AND uuid = ?");
  const operatorOf = one<{ name: string }>("SELECT name FROM operators WHERE server = ? AND uuid = ?");
  const discordOf = one<{ name: string; discord: string }>("SELECT name, discordName AS discord FROM discordNames WHERE server = ? AND uuid = ?");
  // Without the plus of both SQLite would read every entry of the server.
  const ABOUT = `FROM activity WHERE server = @server AND kind IN (${TOLD.map((kind) => `'${kind}'`).join()}) AND at >= @since AND`;
  // In the order of shownPlayers, where only the first one with a name has it.
  const LISTS = { whitelist: "rowid DESC", banned: "created DESC, rowid DESC", operators: "name, uuid" } as const;
  const firstOf = (list: keyof typeof LISTS) => one<{ uuid: string }>(`SELECT uuid FROM ${list === "banned" ? "bans" : list} WHERE server = ? AND name = ? ORDER BY ${LISTS[list]} LIMIT 1`);
  const firsts = { whitelist: firstOf("whitelist"), banned: firstOf("banned"), operators: firstOf("operators") };
  const calledInLog = db.prepare<object, string>(`SELECT details ->> '$.player' ${ABOUT} player = @uuid ORDER BY +id DESC`).pluck();
  // An entry from before the ids counts by its name.
  const entriesOf = db.prepare<object, Omit<Entry, "details"> & { details: string }>(`SELECT at, kind, name AS by, details ${ABOUT} (player = @uuid OR (player IS NULL AND details ->> '$.player' = @name COLLATE NOCASE)) ORDER BY +id DESC`);

  function playedOf(server: string, uuid: string, joinedAt: number | undefined, stats: PlayerStats | null): PlayerInfo["played"] {
    const now = clock();
    const seen = seenOf.get(server, uuid);
    const firstSeen = seen?.firstSeen ?? joinedAt;
    if (firstSeen === undefined) return null;
    const visits = visitsOf.all(server, uuid);
    // Written only once a minute, and not for everyone.
    if (joinedAt !== undefined) {
      const open = visits.find(({ since }) => since === joinedAt);
      if (open) open.until = Math.max(open.until, now);
      else visits.push({ since: joinedAt, until: Math.max(joinedAt, now) });
    }
    const within = (from: number, to: number) => visits.reduce((sum, { since, until }) => sum + Math.max(0, Math.min(until, to) - Math.max(since, from)), 0);
    const days = lastDays(now, timeZoneHere());
    const noted = (seen?.oldPlaytime ?? 0) + within(-Infinity, Infinity);
    const visited = (seen?.oldVisits ?? 0) + visits.length;
    return {
      firstSeen,
      lastSeen: joinedAt === undefined ? Math.min(now, Math.max(seen!.lastSeen, ...visits.map(({ until }) => until))) : now,
      // Minecraft writes its file only now and then.
      playtime: visited || stats ? Math.max(stats?.playtime ?? 0, noted) : null,
      visits: visited || null,
      days: days.map(({ day, from }, i) => ({ day, playtime: within(from, days[i + 1]?.from ?? now) })),
      deaths: stats?.deaths ?? null,
      mobs: stats?.mobs ?? null,
      blocks: stats?.blocks ?? null,
      distance: stats?.distance ?? null,
    };
  }

  /** Says only what a list has under another name than the page. mine: their own entry. */
  function asOf(server: string, uuid: string, name: string, mine: [keyof typeof LISTS, { name: string } | undefined][]): PlayerInfo["as"] {
    const as: PlayerInfo["as"] = {};
    for (const [list, own] of mine) {
      const first = firsts[list].get(server, own?.name ?? name)?.uuid;
      if (!own) {
        if (first !== undefined) as[list] = null;
        continue;
      }
      const shown = isServerName(own.name) && first === uuid ? own.name : uuid;
      if (!samePlayer(shown, name)) as[list] = shown;
    }
    return Object.keys(as).length ? as : undefined;
  }

  return (server: string, uuid: string, right: Right, stats: PlayerStats | null): PlayerInfo | null => {
    const all = right !== "answer";
    const here = playing(server)?.find((one) => one.uuid === uuid);
    const asks = asksOf.all(server, uuid);
    if (!all && !here && !asks.length) return null;
    const about = { server, uuid, since: clock() - KEPT };
    const [listed, ban, tied] = all ? [listOf.get(server, uuid), banOf.get(server, uuid), discordOf.get(server, uuid)] : [];
    const operator = right === "manage" ? operatorOf.get(server, uuid) : undefined;
    const names = [here?.name, asks[0]?.name, seenOf.get(server, uuid)?.name, listed?.name, ban?.name, all ? calledInLog.get(about) : undefined, tied?.name, operator?.name].filter((name) => name !== undefined);
    if (!names.length) return null;
    // One that leads to someone else would do to them what is pressed here.
    const name = names.find((name) => isServerName(name) && find(server, name, right) === uuid) ?? uuid;
    const asked = asks.find(({ discord }) => discord !== null)?.discord ?? undefined;
    const discord = all ? (tied?.discord ?? asked ?? null) : asked;
    const entries = all ? entriesOf.all({ ...about, name }).map((entry): Entry => ({ ...entry, details: JSON.parse(entry.details) })) : [];
    const as = all ? asOf(server, uuid, name, [["whitelist", listed], ["banned", ban], ...(right === "manage" ? [["operators", operator] as ["operators", typeof operator]] : [])]) : undefined;
    return {
      name,
      ...(discord !== undefined && { discord }),
      ...(as && { as }),
      played: playedOf(server, uuid, here?.joinedAt, stats),
      ...(all && { listed: listed ? listedOf(entries) : null, marks: marksOf(entries, ban) }),
    };
  };
}

/** For whoever answers requests there. What they get of it goes by their rights. */
export function playerPage(app: FastifyInstance, parts: Parts) {
  const { config, db, steady } = parts;
  const find = createPlayerFinder(parts);
  const pageOf = createPlayerPage(parts, find);
  const statsOf = createPlayerStats((server) => serverFiles(config.dataDir, server), steady);

  app.get<{ Params: { server: string; player: string } }>("/api/servers/:server/players/:player", { config: { access: { right: "answer" } } }, async (request, reply) => {
    const { server, player } = request.params;
    const uuid = find(server, player, pageRight(request.me!.account, server));
    const stats = uuid === null ? null : await statsOf(server, uuid);
    // The right can be gone by now.
    const page = db.transaction(() => {
      const right = pageRight(askAgain(parts, request).account, server);
      return uuid === null ? null : pageOf(server, uuid, right, stats);
    })();
    return reply.type("application/json; charset=utf-8").send(JSON.stringify(page));
  });
}

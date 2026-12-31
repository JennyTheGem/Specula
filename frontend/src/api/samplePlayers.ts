import { dayOf, EVERY_DAY, nextRun } from "../schedule";
import type { PlayerInfo, PlayerMark, Server } from "./types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The page's chart covers this many days, today included. */
export const DAYS = 14;

export type Session = { from: number; to: number };
type Kept = {
  name: string;
  /** Null for someone who never joined. */
  firstSeen: number | null;
  /** With the one that runs. */
  visits: number;
  /** Playtime from before the sessions. */
  earlier: number;
  sessions: Session[];
  stats: { deaths: number; mobs: number; blocks: number; distance: number };
  listed: NonNullable<PlayerInfo["listed"]> | null;
  /** Newest first. */
  marks: PlayerMark[];
  /** Only the ban that runs is left, and goes when it ends. */
  forgotten?: true;
};

const key = (name: string) => name.toLowerCase();
const same = (a: string) => (b: string) => key(a) === key(b);
const newcomer = (name: string): Kept => ({ name, firstSeen: null, visits: 0, earlier: 0, sessions: [], stats: { deaths: 0, mobs: 0, blocks: 0, distance: 0 }, listed: null, marks: [] });

const within = (sessions: Session[], from: number, to: number) => sessions.reduce((sum, s) => sum + Math.max(0, Math.min(s.to, to) - Math.max(s.from, from)), 0);

/** The same numbers for the same player after every reload. */
function numbers(seed: string) {
  let n = 7;
  for (const char of seed) n = (n * 31 + char.codePointAt(0)!) >>> 0;
  return (low: number, high: number) => {
    n = (Math.imul(n ^ (n >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return low + (((n ^ (n >>> 13)) >>> 0) / 2 ** 32) * (high - low);
  };
}

// Added by hand, has not been there yet.
const NEVER_JOINED = "Birkenrinde";

function firstMarks(server: string, name: string, now: number): PlayerMark[] {
  if (server !== "survival") return [];
  if (name === "xX_griefer_Xx")
    return [
      { action: "ban", at: now - 5 * DAY, by: "admin", reason: "Took apart three houses at spawn", lifted: null },
      { action: "kick", at: now - 6 * DAY, by: "mira", reason: "Leave other people's chests alone" },
    ];
  if (name === "TinkerTom") return [{ action: "kick", at: now - 20 * DAY, by: "mira", reason: "" }];
  if (name === "oxid4te") return [{ action: "ban", at: now - 41 * DAY, by: "admin", reason: "Duplicated diamonds", lifted: { at: now - 38 * DAY, by: "mira" } }];
  return [];
}

function firstOf(server: Server, name: string, now: number): Kept {
  const between = numbers(`${server.id} ${key(name)}`);
  const marks = firstMarks(server.id, name, now);
  const lifted = marks[0]?.lifted;
  const by = server.id === "modded" || between(0, 1) < 0.5 ? "admin" : "mira";
  if (name === NEVER_JOINED) return { ...newcomer(name), listed: { at: now - 2 * DAY, by }, marks };

  const online = server.online.find((p) => same(name)(p.name));
  const ban = server.banned.find((b) => same(name)(b.player));
  // The list says when it ends.
  if (ban && marks[0]?.action === "ban") marks[0].until = ban.until;
  const banned = ban !== undefined;
  // Its log has oxid4te in the crash.
  const last = banned ? { from: marks[0].at - 50 * MINUTE, to: marks[0].at } : server.id === "modded" && name === "oxid4te" ? { from: now - 40 * MINUTE, to: server.since } : null;
  const end = (online?.joinedAt ?? last?.from ?? (server.state === "online" ? now : server.since)) - 2 * HOUR;
  const sessions: Session[] = [];
  for (let day = DAYS - 1; day >= 0; day--) {
    const from = new Date(now - day * DAY).setHours(0, 0, 0, 0) + between(14, 21) * HOUR;
    const to = Math.min(end, from + between(15, 190) * MINUTE);
    if (between(0, 1) < 0.6 && to > from) sessions.push({ from, to });
  }
  if (last) sessions.push(last);

  const age = between(60, 300);
  const earlier = (age - DAYS) * between(0.2, 1.1) * HOUR;
  const hours = (earlier + within(sessions, 0, now)) / HOUR;
  // Nothing attacks in creative.
  const danger = server.id === "creative" ? 0 : 1;
  return {
    name,
    firstSeen: now - age * DAY,
    visits: Math.round(earlier / HOUR / 1.4) + sessions.length + (online ? 1 : 0),
    earlier,
    sessions,
    stats: { deaths: Math.round(hours * between(0.2, 0.9) * danger), mobs: Math.round(hours * between(15, 60) * danger), blocks: Math.round(hours * between(150, 700)), distance: Math.round(hours * between(900, 2600)) },
    // A ban took them off, so they are back since it was lifted.
    listed: server.whitelist.some(same(name)) ? (lifted?.by ? { at: lifted.at, by: lifted.by } : { at: now - age * DAY - between(1, 40) * HOUR, by }) : null,
    marks,
  };
}

/** What Specula will write down itself, and what Minecraft counts in stats/<uuid>.json. */
export function createPlayers(servers: Server[], timeZone: string) {
  const all = new Map<string, Map<string, Kept>>();
  // Of forgotten players, for the chart of when people play. It only counts.
  const nameless = new Map<string, Session[]>();
  const of = (id: string) => {
    if (!all.has(id)) all.set(id, new Map());
    return all.get(id)!;
  };
  const keep = (id: string, name: string) => {
    const known = of(id).get(key(name)) ?? newcomer(name);
    of(id).set(key(name), known);
    return known;
  };
  /** Off the whitelist, without a visit and a mark there is nothing to keep. */
  const drop = (id: string, name: string) => {
    const known = of(id).get(key(name));
    if (known && known.firstSeen === null && !known.listed && !known.marks.length) of(id).delete(key(name));
  };
  const start = Date.now();
  for (const server of servers) for (const name of [...server.whitelist, ...server.banned.map((b) => b.player)]) of(server.id).set(key(name), firstOf(server, name, start));

  const midnights = (now: number) => {
    const found: number[] = [];
    for (let at = now - (DAYS + 1) * DAY; at <= now; at = nextRun({ days: EVERY_DAY, time: "00:00" }, at, timeZone)) found.push(at);
    return found.slice(-DAYS);
  };

  return {
    /** Who came and who left. */
    follow(id: string, before: Server["online"], after: Server["online"]) {
      if (before === after) return;
      const gone = (from: Server["online"], to: Server["online"]) => from.filter((p) => !to.some((other) => same(p.name)(other.name)));
      for (const { name, joinedAt } of gone(after, before)) {
        const known = keep(id, name);
        // It can have been typed in another case.
        known.name = name;
        known.firstSeen ??= joinedAt;
        known.visits++;
      }
      for (const { name, joinedAt } of gone(before, after)) keep(id, name).sessions.push({ from: joinedAt, to: Date.now() });
    },
    /** link: by a direct link that `by` made. */
    list(id: string, name: string, by: string, link?: true) {
      keep(id, name).listed = { at: Date.now(), by, ...(link && { link }) };
    },
    unlist(id: string, name: string) {
      const known = of(id).get(key(name));
      if (known) known.listed = null;
      drop(id, name);
    },
    mark(id: string, name: string, action: PlayerMark["action"], by: string, reason = "", until: number | null = null) {
      keep(id, name).marks.unshift({ action, at: Date.now(), by, reason, ...(action === "ban" && { until, lifted: null }) });
    },
    /** by is null when the time ran out. */
    lift(id: string, name: string, by: string | null) {
      const known = keep(id, name);
      if (known.forgotten) {
        delete known.forgotten;
        known.marks = [];
      }
      known.marks = known.marks.map((mark) => (mark.action === "ban" && !mark.lifted ? { ...mark, lifted: { at: Date.now(), by } } : mark));
      drop(id, name);
    },
    /** Every visit there was, with those that still run. */
    sessions: ({ id, online }: Pick<Server, "id" | "online">): Session[] => [...(nameless.get(id) ?? []), ...[...of(id).values()].flatMap((known) => known.sessions), ...online.map(({ joinedAt }) => ({ from: joinedAt, to: Date.now() }))],
    /** Without `all` it leaves out what a helper does not get, and only knows who is online or has asked to join. kept: the name, when something else still has it. */
    info({ id, online, whitelist, banned, requests, reports, discordNames }: Server, name: string, all: boolean, kept?: string): PlayerInfo | null {
      const is = same(name);
      const known = of(id).get(key(name));
      const here = online.find((p) => is(p.name));
      const asks = requests.filter((r) => is(r.name));
      const [request] = asks;
      if (!all && !here && !request) return null;
      const listed = whitelist.find(is);
      const spelled = here?.name ?? (known?.firstSeen != null ? known.name : undefined) ?? request?.name ?? listed ?? banned.map((b) => b.player).find(is) ?? (known?.marks.length ? known.name : undefined) ?? (all ? (reports?.map((r) => r.player).find(is) ?? discordNames.map((d) => d.player).find(is)) : undefined) ?? kept;
      if (spelled === undefined) return null;

      const now = Date.now();
      const sessions = [...(known?.sessions ?? []), ...(here ? [{ from: here.joinedAt, to: now }] : [])];
      const starts = midnights(now);
      // Anyone can ask under a name, so the one that was accepted comes first.
      const asked = asks.find((r) => r.discord !== null)?.discord ?? undefined;
      const discord = all ? (discordNames.find((d) => is(d.player))?.discord ?? asked ?? null) : asked;
      return {
        name: spelled,
        ...(discord !== undefined && { discord }),
        played: known?.firstSeen != null
          ? {
              firstSeen: known.firstSeen,
              lastSeen: Math.max(known.firstSeen, ...sessions.map((s) => s.to)),
              playtime: known.earlier + within(sessions, 0, now),
              visits: known.visits,
              days: starts.map((from, i) => ({ day: new Date(dayOf(from, timeZone) * DAY).toISOString().slice(0, 10), playtime: within(sessions, from, starts[i + 1] ?? now) })),
              ...known.stats,
            }
          : null,
        ...(all && { listed: listed ? (known?.listed ?? null) : null, marks: known?.marks ?? [] }),
      };
    },
    /** More than the running ban of someone who is forgotten. */
    has: (name: string) => [...all.values()].some((players) => players.has(key(name)) && !players.get(key(name))!.forgotten),
    /** On every server. */
    forgetPlayer(name: string) {
      for (const [id, players] of all) {
        const known = players.get(key(name));
        if (!known) continue;
        const ban = known.marks.find((mark) => mark.action === "ban" && !mark.lifted);
        nameless.set(id, [...(nameless.get(id) ?? []), ...known.sessions]);
        if (ban) players.set(key(name), { ...newcomer(known.name), marks: [ban], forgotten: true });
        else players.delete(key(name));
      }
    },
    forget(id: string) {
      all.delete(id);
      nameless.delete(id);
    },
  };
}

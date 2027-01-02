import { wallTime } from "../../shared/wallTime.ts";
import type { Db } from "./db.ts";
import type { Playing } from "./whoPlays.ts";

const DAY = 86_400_000;
/** The days a player's page shows, today included. */
export const DAYS_SHOWN = 14;
/** For each server. One whose players come and go all the time would fill the database. */
export const VISITS_A_DAY = 10_000;

export type Visit = { since: number; until: number };

/** When the day began there. day is its midnight as wallTime counts. In some places the clock skips midnight, in others it comes twice. */
function beginOf(day: number, timeZone: string) {
  const begins = [day - DAY, day + DAY].map((at) => day - (wallTime(at, timeZone) - at)).sort((a, b) => a - b);
  return begins.find((at) => wallTime(at, timeZone) >= day) ?? begins[1];
}

/** The last days there, today last. day is YYYY-MM-DD, from is when it began. */
export function lastDays(now: number, timeZone: string, count = DAYS_SHOWN) {
  const wall = wallTime(now, timeZone);
  return Array.from({ length: count }, (_, i) => {
    const day = wall - (wall % DAY) - (count - 1 - i) * DAY;
    return { day: new Date(day).toISOString().slice(0, 10), from: beginOf(day, timeZone) };
  });
}

/** Writes visits, for one answer of a server. Inside a change, as all of this file. */
export function visitWriter(db: Db, server: string, at: number) {
  // The clock can be set back, and what was counted stays.
  const goOn = db.prepare("UPDATE visits SET until = max(until, ?) WHERE server = ? AND uuid = ? AND since = ?");
  const add = db.prepare("INSERT INTO visits (server, uuid, since, until) VALUES (?, ?, ?, ?)");
  let left: number | null = null;
  return {
    /** Here until now, by the joinedAt of who plays. One that is not there yet begins. */
    here(uuid: string, since: number) {
      if (goOn.run(at, server, uuid, since).changes) return;
      left ??= VISITS_A_DAY - db.prepare<[string, number], number>("SELECT count(*) FROM visits WHERE server = ? AND since > ?").pluck().get(server, at - DAY)!;
      if (left-- > 0) add.run(server, uuid, since, Math.max(since, at));
    },
    /** Until now, when there is a visit. */
    left: (uuid: string, since: number) => void goOn.run(at, server, uuid, since),
  };
}

/** What ended before the first day a page shows goes into the sums of its player. One that still runs stays, or it would count twice. */
export function sumUpVisits(db: Db, before: number) {
  const key = (server: string, uuid: string, since: number) => `${server} ${uuid} ${since}`;
  const playing = db.prepare<[], { id: string; online: string }>("SELECT id, online FROM servers WHERE online IS NOT NULL").all();
  const open = new Set(playing.flatMap(({ id, online }) => (JSON.parse(online) as Playing[]).map(({ uuid, joinedAt }) => key(id, uuid, joinedAt))));
  const sum = db.prepare("UPDATE seenPlayers SET oldVisits = oldVisits + 1, oldPlaytime = oldPlaytime + ? WHERE server = ? AND uuid = ?");
  const drop = db.prepare("DELETE FROM visits WHERE server = ? AND uuid = ? AND since = ?");
  for (const { server, uuid, since, until } of db.prepare<[number], Visit & { server: string; uuid: string }>("SELECT server, uuid, since, until FROM visits WHERE until <= ?").all(before)) {
    if (open.has(key(server, uuid, since))) continue;
    sum.run(until - since, server, uuid);
    drop.run(server, uuid, since);
  }
}

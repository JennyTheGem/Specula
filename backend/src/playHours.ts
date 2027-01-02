import type { FastifyInstance } from "fastify";
import { hourStart, HOURS_KEPT, type PlayHour, type PlayHours } from "../../shared/playHours.ts";
import type { Parts } from "./parts.ts";
import { lastDays, sumUpVisits } from "./visits.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How long a row stays after its hour. */
const LASTS = 8 * 24 * HOUR;
/** So often it is noted which servers are off, and old rows and visits go. */
export const LOOK = MINUTE;

let last = { named: "UTC", taken: "UTC" };

/** The time zone of this computer, UTC when Node names none, or one that Intl refuses, such as Etc/Unknown. */
export function timeZoneHere() {
  // For some TZ Node has no name at all, whatever TypeScript says. Intl refuses "" too.
  const { timeZone = "" }: { timeZone?: string } = Intl.DateTimeFormat().resolvedOptions();
  if (timeZone !== last.named) {
    let taken = timeZone;
    try {
      new Intl.DateTimeFormat("en", { timeZone });
    } catch {
      taken = "UTC";
    }
    last = { named: timeZone, taken };
  }
  return last.taken;
}

/** So many play right now, as the server just said. Inside a change. Comes every few seconds, so only a larger number is written. */
export const noteHour = ({ db, clock }: Pick<Parts, "db" | "clock">, server: string, players: number) =>
  void db
    .prepare("INSERT INTO playHours (server, at, players) SELECT id, ?, ? FROM servers WHERE id = ? AND removedAt IS NULL ON CONFLICT DO UPDATE SET players = excluded.players WHERE players IS NULL OR players < excluded.players")
    .run(hourStart(clock(), timeZoneHere()), players, server);

export function playHours(app: FastifyInstance, { db, clock, sessions }: Parts) {
  /** Which servers were online in this hour. One that did not say who plays was not off either. */
  const wasUp = { at: 0, servers: new Set<string>() };
  /** The first day of the last time old visits went. */
  let summedUp: number | null = null;

  function look(isStart: boolean) {
    const now = clock();
    const at = hourStart(now, timeZoneHere());
    if (wasUp.at !== at) {
      wasUp.at = at;
      wasUp.servers.clear();
    }
    // At the start online is only what was saved before.
    if (!isStart) for (const id of db.prepare<[], string>("SELECT id FROM servers WHERE state = 'online' AND removedAt IS NULL").pluck().all()) wasUp.servers.add(id);
    const up = JSON.stringify([...wasUp.servers]);
    const [{ from }] = lastDays(now, timeZoneHere());
    sessions.change(() => {
      // Later than now: the clock was set back.
      db.prepare("DELETE FROM playHours WHERE at <= ? OR at > ?").run(now - LASTS - HOUR, now + MINUTE);
      db.prepare("DELETE FROM playHours WHERE at = ? AND players IS NULL AND server IN (SELECT value FROM json_each(?))").run(at, up);
      db.prepare("INSERT INTO playHours (server, at, players) SELECT id, ?, NULL FROM servers WHERE state IN ('offline', 'crashed') AND removedAt IS NULL AND id NOT IN (SELECT value FROM json_each(?)) ON CONFLICT DO NOTHING").run(at, up);
      if (summedUp !== from) sumUpVisits(db, from);
    });
    summedUp = from;
  }
  function tick(isStart = false) {
    try {
      if (db.open) look(isStart);
    } catch (error) {
      // Such as a full disk: the next round tries again.
      process.emitWarning(error instanceof Error ? error : String(error));
    }
  }
  tick(true);
  const timer = setInterval(tick, LOOK).unref();
  app.addHook("onClose", async () => clearInterval(timer));

  app.get<{ Params: { server: string } }>("/api/servers/:server/playHours", { config: { access: { right: "players" } } }, async ({ params }): Promise<PlayHours> => {
    const timeZone = timeZoneHere();
    const end = hourStart(clock(), timeZone);
    const hours = db.prepare<[string, number, number], PlayHour>("SELECT at, players FROM playHours WHERE server = ? AND at >= ? AND at < ? ORDER BY at").all(params.server, end - HOURS_KEPT * HOUR, end);
    return { timeZone, hours: hours.slice(-HOURS_KEPT) };
  });
}

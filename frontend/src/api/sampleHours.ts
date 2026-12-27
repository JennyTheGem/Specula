import { hourStart, HOURS_KEPT, type PlayHour } from "../playHours";
import { uptimeDays, type Span, type Watched } from "../uptime";
import type { Session } from "./samplePlayers";
import type { Server } from "./types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The night Survival was off, from and to. */
export const nightOff = (now: number) => [2, 9].map((hour) => new Date(now).setHours(hour, 0, 0, 0) - 4 * DAY);

/** Days ago, the hour it began and how many it lasted. */
const past = (now: number, ...spans: [ago: number, hour: number, hours: number][]): Span[] =>
  spans.map(([ago, hour, hours]) => {
    const from = new Date(now).setHours(hour, 0, 0, 0) - ago * DAY;
    return { from, to: from + hours * HOUR };
  });

const isNew = (since: number): Watched => ({ since, off: [], maintenance: [], unknown: [] });

/** As if Specula had watched it for a while. */
function firstWatched({ id, state, since }: Server, now: number): Watched {
  if (id === "survival") {
    const [from, to] = nightOff(now);
    return {
      since: now - 400 * DAY,
      off: [...past(now, [83, 15, 1.5], [58, 20, 9], [57, 9, 2], [36, 18, 0.5], [21, 3, 5], [12, 16, 0.2]), { from, to }, { from: since - 3 * MINUTE, to: since }],
      maintenance: past(now, [44, 9, 30]),
      unknown: past(now, [71, 13, 62]),
    };
  }
  const creative = id === "creative";
  return {
    ...isNew(now - (creative ? 40 : 12) * DAY),
    off: [...(creative ? past(now, [30, 1, 8], [9, 2, 11]) : past(now, [6, 19, 3])), ...(state === "online" ? [] : [{ from: since, to: Infinity }])],
  };
}

/** Whether it is so from now on. The last span can be open. */
function note(spans: Span[], is: boolean, now: number) {
  const last = spans.at(-1);
  const was = last?.to === Infinity;
  if (was && !is) last!.to = now;
  if (!was && is) spans.push({ from: now, to: Infinity });
}

function mostAtOnce(sessions: Session[], from: number, to: number) {
  const there = sessions.filter((s) => s.from < to && s.to > from);
  return Math.max(0, ...there.map((one) => there.filter((s) => s.from <= Math.max(from, one.from) && s.to > Math.max(from, one.from)).length));
}

/** What Specula will write down each hour: how long the server ran and the most players at once. The chart of when people play and the uptime both read it. */
export function createHours(servers: Server[], timeZone: string) {
  const start = Date.now();
  const all = new Map(servers.map((server) => [server.id, firstWatched(server, start)]));
  const of = (id: string) => all.get(id) ?? isNew(Infinity);

  return {
    /** It is new, or its state may have changed. */
    follow({ id, state, maintenance }: Pick<Server, "id" | "state" | "maintenance">) {
      const now = Date.now();
      const known = all.get(id) ?? isNew(now);
      all.set(id, known);
      note(known.off, state !== "online", now);
      note(known.maintenance, maintenance !== null, now);
    },
    of(id: string, sessions: Session[]): PlayHour[] {
      const { since, off } = of(id);
      const end = hourStart(Date.now(), timeZone);
      return Array.from({ length: HOURS_KEPT }, (_, i) => end - (HOURS_KEPT - i) * HOUR)
        .filter((at) => at + HOUR > since)
        .map((at) => ({ at, players: off.some((o) => o.from <= at && o.to >= at + HOUR) ? null : mostAtOnce(sessions, at, at + HOUR) }));
    },
    uptime: (id: string) => uptimeDays(of(id), Date.now(), timeZone),
    forget: (id: string) => void all.delete(id),
  };
}

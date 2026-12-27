import { hourStart, HOURS_KEPT, type PlayHour } from "../playHours";
import type { Session } from "./samplePlayers";
import type { Server } from "./types";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** The night Survival was off, from and to. */
export const nightOff = (now: number) => [2, 9].map((hour) => new Date(now).setHours(hour, 0, 0, 0) - 4 * DAY);

/** Off and on again. The last one can be open. */
type Kept = { since: number; off: { from: number; to: number }[] };

function mostAtOnce(sessions: Session[], from: number, to: number) {
  const there = sessions.filter((s) => s.from < to && s.to > from);
  return Math.max(0, ...there.map((one) => there.filter((s) => s.from <= Math.max(from, one.from) && s.to > Math.max(from, one.from)).length));
}

/** What Specula will write down each hour: whether the server ran and the most players at once. */
export function createHours(servers: Server[], timeZone: string) {
  const start = Date.now();
  const [from, to] = nightOff(start);
  const all = new Map<string, Kept>(
    servers.map(({ id, state, since }) => [id, { since: 0, off: [...(id === "survival" ? [{ from, to }] : []), ...(state === "online" ? [] : [{ from: since, to: Infinity }])] }]),
  );

  return {
    /** It is new, or its state may have changed. */
    follow({ id, state }: Pick<Server, "id" | "state">) {
      const now = Date.now();
      const known = all.get(id) ?? { since: now, off: [] };
      all.set(id, known);
      const last = known.off.at(-1);
      const off = last?.to === Infinity;
      if (off && state === "online") last!.to = now;
      if (!off && state !== "online") known.off.push({ from: now, to: Infinity });
    },
    of(id: string, sessions: Session[]): PlayHour[] {
      const { since, off } = all.get(id) ?? { since: Infinity, off: [] };
      const end = hourStart(Date.now(), timeZone);
      return Array.from({ length: HOURS_KEPT }, (_, i) => end - (HOURS_KEPT - i) * HOUR)
        .filter((at) => at + HOUR > since)
        .map((at) => ({ at, players: off.some((o) => o.from <= at && o.to >= at + HOUR) ? null : mostAtOnce(sessions, at, at + HOUR) }));
    },
    forget: (id: string) => void all.delete(id),
  };
}

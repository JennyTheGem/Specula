import { dayOf, momentOf } from "./schedule";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const UPTIME_DAYS = 90;
/** What fits a phone. */
export const UPTIME_DAYS_NARROW = 30;

/** Whole minutes of one day, YYYY-MM-DD in the time zone of the host. The rest of it was not measured. A stop and a crash are both off. */
export type UptimeDay = { day: string; on: number; off: number; maintenance: number };

export type Span = { from: number; to: number };
/** Since when the server is watched, and when it was not running, under maintenance, or Specula itself was off. The spans of one kind do not overlap, an open one ends at Infinity. */
export type Watched = { since: number; off: Span[]; maintenance: Span[]; unknown: Span[] };

const inside = (spans: Span[], { from, to }: Span) => spans.map((span) => ({ from: Math.max(span.from, from), to: Math.min(span.to, to) })).filter((span) => span.to > span.from);
const common = (spans: Span[], others: Span[]) => spans.flatMap((span) => inside(others, span));
const without = (spans: Span[], others: Span[]) =>
  others.reduce((left, { from, to }) => left.flatMap((span) => inside([{ from: span.from, to: from }, { from: to, to: span.to }], span)), spans);
const length = (spans: Span[]) => spans.reduce((sum, { from, to }) => sum + to - from, 0);

/** The last days, today last and only as far as it is. */
export function uptimeDays({ since, off, maintenance, unknown }: Watched, now: number, timeZone: string): UptimeDay[] {
  const today = dayOf(now, timeZone);
  const starts = Array.from({ length: UPTIME_DAYS + 1 }, (_, i) => momentOf((today - UPTIME_DAYS + 1 + i) * DAY, timeZone));
  return starts.slice(0, -1).map((from, i) => {
    const measured = without(inside([{ from: since, to: now }], { from, to: starts[i + 1] }), unknown);
    // Everyone is told about maintenance, so it says nothing about what the server did meanwhile.
    const open = without(measured, maintenance);
    const down = length(common(open, off));
    return {
      day: new Date((today - UPTIME_DAYS + 1 + i) * DAY).toISOString().slice(0, 10),
      on: Math.floor((length(open) - down) / MINUTE),
      // The shortest stop still counts.
      off: Math.ceil(down / MINUTE),
      maintenance: Math.round((length(measured) - length(open)) / MINUTE),
    };
  });
}

/** 0 to 100 with one decimal, null when nothing counts. 100 means never off, 0 never on. */
export function uptimeShare(days: Pick<UptimeDay, "on" | "off">[]) {
  const [on, off] = days.reduce((sum, day) => [sum[0] + day.on, sum[1] + day.off], [0, 0]);
  if (on + off === 0) return null;
  const share = Math.round((on / (on + off)) * 1000) / 10;
  return Math.max(on ? 0.1 : 0, Math.min(off ? 99.9 : 100, share));
}

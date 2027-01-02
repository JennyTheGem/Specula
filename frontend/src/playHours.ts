import type { PlayHour, PlayHours } from "../../shared/playHours.ts";
import { EVERY_DAY, wallTime, weekdayOf } from "./schedule";

export { hourStart, HOURS_KEPT } from "../../shared/playHours.ts";
export type { PlayHour, PlayHours } from "../../shared/playHours.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Seven days from Monday with 24 hours each. undefined is an hour that was never recorded. */
export type Week = (number | null | undefined)[][];

const larger = (a: number | null, b: number | null) => (a === null || b === null ? (a ?? b) : Math.max(a, b));

export function weekOf({ hours, timeZone }: PlayHours): Week {
  const week: Week = EVERY_DAY.map(() => Array.from({ length: 24 }));
  let last: (PlayHour & { slot: number }) | undefined;
  const set = (slot: number, players: number | null) => void (week[Math.floor(slot / 24)][slot % 24] = players);
  for (const { at, players } of [...hours].sort((a, b) => a.at - b.at)) {
    const wall = wallTime(at, timeZone);
    const slot = (weekdayOf(Math.floor(wall / DAY)) - 1) * 24 + Math.floor((wall % DAY) / HOUR);
    const next = last?.at === at - HOUR ? last : undefined;
    // The clock went back: both hours have the same name. It went ahead: the one it left out never was.
    if (next && (next.slot + 2) % 168 === slot) set((next.slot + 1) % 168, next.players);
    set(slot, next?.slot === slot ? larger(next.players, players) : players);
    last = { at, players, slot };
  }
  return week;
}

const isNumber = (value: unknown): value is number => typeof value === "number";
export const mostOf = (week: Week) => Math.max(-1, ...week.flat().filter(isNumber));

/** The hour with the most players, of several the one with the most around it. Day from 1, Monday. Null when nobody was there. */
export function busiest(week: Week) {
  const flat = week.flat();
  const around = (slot: number) => (flat[(slot + 167) % 168] ?? 0) + (flat[(slot + 1) % 168] ?? 0);
  let best = -1;
  flat.forEach((players, slot) => {
    if (players && (best < 0 || players > flat[best]! || (players === flat[best] && around(slot) > around(best)))) best = slot;
  });
  return best < 0 ? null : { day: Math.floor(best / 24) + 1, hour: best % 24, players: flat[best]! };
}

/** From one full hour to another, past midnight when `to` is not later. players is the most there were at once. */
export type Quiet = { from: number; to: number; players: number };

/** The longest stretch of the day in which the fewest were online, on all of these days. Null when it knows too little, or every hour is the same. */
export function quietest(week: Week, days: number[] = EVERY_DAY): Quiet | null {
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const known = days.map((day) => week[day - 1][hour]).filter(isNumber);
    return { known: known.length, most: Math.max(0, ...known), sum: known.reduce((sum, one) => sum + one, 0) };
  });
  // An hour in which the server was mostly off says little.
  const enough = Math.max(1, ...hours.map(({ known }) => known / 2));
  const score = hours.map(({ known, most, sum }) => (known >= enough ? most * 1e6 + sum : Infinity));
  const least = Math.min(...score);
  if (least === Infinity || score.every((one) => one === least)) return null;
  let best = { from: 0, length: 0 };
  for (let from = 0; from < 24; from++) {
    let length = 0;
    while (length < 24 && score[(from + length) % 24] === least) length++;
    if (length > best.length) best = { from, length };
  }
  return { from: best.from, to: (best.from + best.length) % 24, players: hours[best.from].most };
}

export const hourText = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/** A time for a job on these days: the middle of their quietest stretch. When they are all the same, that of the whole week. */
export function quietTime(week: Week, days: number[]) {
  const quiet = quietest(week, days) ?? quietest(week);
  if (!quiet) return null;
  const { from, to, players } = quiet;
  return { time: hourText((from + Math.floor((((to - from + 24) % 24) || 24) / 2)) % 24), players };
}

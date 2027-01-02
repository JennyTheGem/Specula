import { wallTime } from "./wallTime.ts";

const HOUR = 60 * 60_000;
/** Whole hours, one more than 7 days have: the night the clock goes back needs it. */
export const HOURS_KEPT = 7 * 24 + 1;

/** The most players at once in one whole hour, null when the server was off for all of it. An hour that was never recorded is missing. */
export type PlayHour = { at: number; players: number | null };
/** Oldest first, without the hour that still runs. timeZone is the one of the schedule. */
export type PlayHours = { timeZone: string; hours: PlayHour[] };

/** When the hour began, on the clock there. */
export const hourStart = (at: number, timeZone: string) => at - (at % 1000) - (wallTime(at, timeZone) % HOUR);

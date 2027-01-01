import type { JobAction } from "../../shared/server.ts";
import { WAITS } from "./countdown";

export type { JobAction, NextJob } from "../../shared/server.ts";

// The form and the backend ask the same questions.

export const JOB_ACTIONS = ["backup", "restart"] as const satisfies JobAction[];
/** Days go from 1, Monday, to 7. The time is HH:MM in the host's time zone. Wait is how many seconds before that players are told, 0 for never. */
export type Job = { id: string; action: JobAction; days: number[]; time: string; on: boolean; wait: number };
/** Something else was under way, the server or Specula did not run. */
export type SkipReason = "countdown" | "backup" | "restore" | "stopped" | "missed";
/** A job whose last run did not happen. */
export type Skipped = { job: string; at: number; why: SkipReason };

export const sameTimes = (a: Job, b: Job | undefined) => a.on === b?.on && a.time === b.time && a.days.join() === b.days.join();
/** Whether backups run at other times than before. Each can push out the oldest one, so that needs the password. */
export const plansBackups = (jobs: Job[], before: Job[]) =>
  jobs.some((job) => job.action === "backup" && job.on && !before.some((old) => old.id === job.id && old.action === "backup" && sameTimes(job, old)));

export const MAX_JOBS = 20;
export const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
export const DAILY_BACKUP: Omit<Job, "id"> = { action: "backup", days: EVERY_DAY, time: "04:00", on: true, wait: 15 * 60 };

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (time: unknown) => typeof time === "string" && TIME.test(time);
const isDay = (day: unknown) => EVERY_DAY.includes(day as number);

export function isJob(value: unknown): value is Job {
  const { id, action, days, time, on, wait } = Object(value) as Partial<Job>;
  return (
    typeof id === "string" && id.length > 0 && id.length <= 40 &&
    JOB_ACTIONS.includes(action!) &&
    Array.isArray(days) && days.length > 0 && days.every(isDay) && new Set(days).size === days.length &&
    isTime(time) &&
    typeof on === "boolean" &&
    (wait === 0 || WAITS.includes(wait!))
  );
}
export const areJobs = (value: unknown): value is Job[] => Array.isArray(value) && value.length <= MAX_JOBS && value.every(isJob) && new Set(value.map((job) => job.id)).size === value.length;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const clocks = new Map<string, Intl.DateTimeFormat>();
/** What a clock on the wall shows there, as if it hung in UTC. */
export function wallTime(at: number, timeZone: string) {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    clocks.set(timeZone, clock);
  }
  const { year, month, day, hour, minute, second } = Object.fromEntries(clock.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

/** The first moment the clock shows it. When it jumps over it, the first one after the jump. */
export function momentOf(wall: number, timeZone: string): number {
  const found = [wall - DAY, wall + DAY].map((near) => wall - (wallTime(near, timeZone) - near)).filter((at) => wallTime(at, timeZone) === wall);
  return found.length ? Math.min(...found) : momentOf(wall + MINUTE, timeZone);
}

/** Days since 1970, as the clock there counts them. */
export const dayOf = (at: number, timeZone: string) => Math.floor(wallTime(at, timeZone) / DAY);
// Day 0, the 1st of January 1970, was a Thursday.
export const weekdayOf = (day: number) => ((day + 3) % 7) + 1;

/** When a job runs next, after that moment. */
export function nextRun({ days, time }: Pick<Job, "days" | "time">, after: number, timeZone: string) {
  const [hours, minutes] = time.split(":").map(Number);
  const today = dayOf(after, timeZone);
  for (let day = today; ; day++) {
    if (!days.includes(weekdayOf(day))) continue;
    const at = momentOf(day * DAY + (hours * 60 + minutes) * MINUTE, timeZone);
    if (at > after) return at;
  }
}

/** Jobs at the same moment are one. A backup stops the server anyway, so it counts for the restart too. */
export type Run = { at: number; begin: number; action: JobAction; jobs: Job[] };

/** What comes, the next one first. `next` has the moment of each job that is on. */
export function comingRuns(jobs: Job[], next: Map<string, number>): Run[] {
  const together = new Map<number, Job[]>();
  for (const job of jobs) {
    const at = next.get(job.id);
    if (at !== undefined) together.set(at, [...(together.get(at) ?? []), job]);
  }
  return [...together]
    .map(([at, same]) => ({ at, begin: at - Math.max(...same.map((job) => job.wait)) * 1000, action: same.some((job) => job.action === "backup") ? ("backup" as const) : ("restart" as const), jobs: same }))
    .sort((a, b) => a.at - b.at);
}

const weekdays = new Map<string, Intl.DateTimeFormat>();
function dayName(day: number, language: string | undefined, weekday: "short" | "long") {
  const key = `${language} ${weekday}`;
  let format = weekdays.get(key);
  if (!format) weekdays.set(key, (format = new Intl.DateTimeFormat(language, { weekday, timeZone: "UTC" })));
  // 1970 started on a Thursday, so the 5th was a Monday.
  return format.format((day + 3) * DAY);
}
export const shortDay = (day: number, language: string | undefined) => dayName(day, language, "short");
export const longDay = (day: number, language: string | undefined) => dayName(day, language, "long");

/** Neighbours as pairs: [[1, 5], [7, 7]] is Monday to Friday and Sunday. Two days stay two. */
export function dayRanges(days: number[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const day of [...days].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last?.[1] === day - 1) last[1] = day;
    else ranges.push([day, day]);
  }
  return ranges.flatMap(([from, to]) => (to - from === 1 ? [[from, from], [to, to]] : [[from, to]]) as [number, number][]);
}

/** "today 04:00", as the host's clock shows it. */
export function momentText(at: number, timeZone: string, language: string | undefined, now = Date.now()) {
  const days = dayOf(at, timeZone) - dayOf(now, timeZone);
  const time = new Date(wallTime(at, timeZone)).toISOString().slice(11, 16);
  if (Math.abs(days) < 2) return `${new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(days, "day")} ${time}`;
  if (days > 0 && days < 7) return `${new Intl.DateTimeFormat(language, { timeZone, weekday: "long" }).format(at)} ${time}`;
  return `${new Intl.DateTimeFormat(language, { timeZone, weekday: "short", day: "numeric", month: "short" }).format(at)}, ${time}`;
}

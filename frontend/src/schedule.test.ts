import { expect, test } from "vitest";

import { areJobs, comingRuns, DAILY_BACKUP, dayRanges, isJob, longDay, MAX_JOBS, momentText, nextRun, shortDay, type Job } from "./schedule";

const ZONE = "Europe/Berlin";
const job = (patch: Partial<Job> = {}): Job => ({ id: "a", ...DAILY_BACKUP, ...patch });
const at = (iso: string) => Date.parse(iso);
const next = (patch: Partial<Job>, after: string, zone = ZONE) => new Date(nextRun(job(patch), at(after), zone)).toISOString();

test("the next run is later today, on the next chosen day, or in the next week", () => {
  // The 28th of December 2026 is a Monday.
  expect(next({}, "2026-12-28T02:59:59Z")).toBe("2026-12-28T03:00:00.000Z");
  expect(next({}, "2026-12-28T03:00:00Z")).toBe("2026-12-29T03:00:00.000Z");
  expect(next({ days: [7] }, "2026-12-28T03:00:00Z")).toBe("2027-01-03T03:00:00.000Z");
  expect(next({ days: [1] }, "2026-12-28T03:00:00Z")).toBe("2027-01-04T03:00:00.000Z");
  // Sunday night in Berlin is still Sunday in UTC.
  expect(next({ days: [1], time: "00:30" }, "2026-12-27T22:00:00Z")).toBe("2026-12-27T23:30:00.000Z");
});

test("a time the clock jumps over runs at the next one there is, once", () => {
  // 02:00 becomes 03:00 on the 28th of March 2027.
  expect(next({ time: "02:30" }, "2027-03-27T12:00:00Z")).toBe("2027-03-28T01:00:00.000Z");
  expect(next({ time: "02:30" }, "2027-03-28T01:00:00Z")).toBe("2027-03-29T00:30:00.000Z");
  expect(next({ time: "04:00" }, "2027-03-27T12:00:00Z")).toBe("2027-03-28T02:00:00.000Z");
});

test("a time that comes twice runs the first time only", () => {
  // 03:00 becomes 02:00 on the 31st of October 2027.
  expect(next({ time: "02:30" }, "2027-10-30T12:00:00Z")).toBe("2027-10-31T00:30:00.000Z");
  expect(next({ time: "02:30" }, "2027-10-31T00:30:00Z")).toBe("2027-11-01T01:30:00.000Z");
  expect(next({ time: "02:30" }, "2027-10-31T00:59:00Z")).toBe("2027-11-01T01:30:00.000Z");
});

test("other time zones count their own days, also with half hours", () => {
  expect(next({ days: [1] }, "2026-12-27T00:00:00Z", "Asia/Kolkata")).toBe("2026-12-27T22:30:00.000Z");
  expect(next({ days: [1] }, "2026-12-28T00:00:00Z", "America/New_York")).toBe("2026-12-28T09:00:00.000Z");
});

test("jobs at the same time are one run: the backup, with the longest notice", () => {
  const jobs = [job({ id: "r", action: "restart", wait: 60 }), job({ id: "b", wait: 300 }), job({ id: "x", action: "restart", wait: 0 })];
  const runs = comingRuns(jobs, new Map([["r", 1_000_000], ["b", 1_000_000], ["x", 900_000]]));
  expect(runs.map((run) => [run.at, run.begin, run.action, run.jobs.map((one) => one.id)])).toEqual([
    [900_000, 900_000, "restart", ["x"]],
    [1_000_000, 700_000, "backup", ["r", "b"]],
  ]);
  expect(comingRuns(jobs, new Map())).toEqual([]);
});

test("the backend takes only what the form can make", () => {
  expect(isJob(job())).toBe(true);
  expect(isJob(job({ wait: 0, time: "23:59", days: [7] }))).toBe(true);
  const wrong: object[] = [{ id: "" }, { id: 1 }, { action: "stop" }, { action: "constructor" }, { days: [] }, { days: [0] }, { days: [8] }, { days: [1, 1] }, { days: ["1"] }, { days: "1" }, { time: "" }, { time: "24:00" }, { time: "4:00" }, { time: "04:00\n" }, { on: 1 }, { wait: 61 }, { wait: -60 }, { wait: NaN }];
  for (const patch of wrong) expect(isJob({ ...job(), ...patch }), JSON.stringify(patch)).toBe(false);
  for (const value of [null, undefined, 1, "job", []]) expect(isJob(value)).toBe(false);
  const many = (count: number) => Array.from({ length: count }, (_, i) => job({ id: `${i}` }));
  expect([areJobs([]), areJobs(many(MAX_JOBS)), areJobs(many(MAX_JOBS + 1)), areJobs([job(), job()]), areJobs({})]).toEqual([true, true, false, false, false]);
});

test("days read as ranges, two in a row stay two", () => {
  expect(dayRanges([5, 1, 2, 3, 4])).toEqual([[1, 5]]);
  expect(dayRanges([7, 1, 3, 4])).toEqual([[1, 1], [3, 3], [4, 4], [7, 7]]);
  expect(dayRanges([])).toEqual([]);
  expect([shortDay(1, "en"), shortDay(1, "de"), longDay(7, "de")]).toEqual(["Mon", "Mo", "Sonntag"]);
});

test("a moment reads as the host's clock shows it", () => {
  const now = at("2026-12-28T12:00:00Z");
  const text = (iso: string, language = "en") => momentText(at(iso), ZONE, language, now);
  expect(text("2026-12-28T23:30:00Z")).toBe("tomorrow 00:30");
  expect([text("2026-12-28T15:00:00Z", "de"), text("2026-12-29T03:00:00Z", "de"), text("2026-12-27T03:00:00Z", "de")]).toEqual(["heute 16:00", "morgen 04:00", "gestern 04:00"]);
  expect(text("2027-01-02T11:00:00Z")).toBe("Saturday 12:00");
  expect(text("2027-01-04T03:00:00Z")).toBe("Mon, Jan 4, 04:00");
});

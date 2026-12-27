import { expect, test } from "vitest";

import { createSample } from "./api/sample";
import { busiest, hourStart, HOURS_KEPT, mostOf, quietest, quietTime, weekOf, type PlayHour, type Week } from "./playHours";

const HOUR = 3_600_000;
const BERLIN = "Europe/Berlin";
/** The last hours up to that moment. */
const recorded = (end: string, players: (at: number) => number | null, count = HOURS_KEPT): PlayHour[] =>
  Array.from({ length: count }, (_, i) => Date.parse(end) - (count - i) * HOUR).map((at) => ({ at, players: players(at) }));
const flat = (value: number | null = 0): Week => Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => value));

test("an hour goes to its weekday on the host's clock, and the newest one counts", () => {
  // Monday 23:00 UTC is Tuesday 00:00 in Berlin.
  const at = Date.parse("2026-01-05T23:00:00Z");
  const hours = recorded("2026-01-12T23:00:00Z", (one) => (one === at ? 4 : 0));
  expect(weekOf({ hours, timeZone: BERLIN })[1][0]).toBe(4);
  expect(weekOf({ hours, timeZone: "UTC" })[0][23]).toBe(4);
  // A week later the same hour was over too.
  expect(weekOf({ hours: [...hours, { at: at + 168 * HOUR, players: 1 }], timeZone: BERLIN })[1][0]).toBe(1);
});

test("offline, nobody and never recorded stay three different things", () => {
  const week = weekOf({ hours: recorded("2026-01-12T00:00:00Z", (at) => (at < Date.parse("2026-01-11T12:00:00Z") ? null : 0), 24), timeZone: "UTC" });
  expect([week[6][11], week[6][12], week[5][12]]).toEqual([null, 0, undefined]);
  expect(week.flat().filter((one) => one === undefined)).toHaveLength(144);
});

test("no hour is missing when the clock changes", () => {
  // On 25 October 2026 at 03:00 it goes back, on 28 March 2027 at 02:00 ahead.
  const back = Date.parse("2026-10-25T00:00:00Z");
  const autumn = weekOf({ hours: recorded("2026-10-28T12:00:00Z", (at) => (at === back ? 5 : at === back + HOUR ? 2 : 0)), timeZone: BERLIN });
  expect(autumn.flat()).not.toContain(undefined);
  expect(autumn[6][2]).toBe(5);
  const spring = weekOf({ hours: recorded("2027-03-30T12:00:00Z", (at) => (at === Date.parse("2027-03-28T00:00:00Z") ? 3 : 0)), timeZone: BERLIN });
  expect(spring.flat()).not.toContain(undefined);
  expect([spring[6][1], spring[6][2], spring[6][3]]).toEqual([3, 3, 0]);
});

test("the busiest hour is the one with the most around it", () => {
  const week = flat();
  week[2][15] = 4;
  week[5][20] = 4;
  week[5][21] = 3;
  expect(busiest(week)).toEqual({ day: 6, hour: 20, players: 4 });
  expect(busiest(flat())).toBeNull();
  expect(busiest(flat(null))).toBeNull();
  expect([mostOf(week), mostOf(flat(null))]).toEqual([4, -1]);
});

test("the quietest stretch runs past midnight and holds on every day", () => {
  const week = flat(2);
  for (const day of week) for (const hour of [22, 23, 0, 1, 2, 12, 13]) day[hour] = 0;
  expect(quietest(week)).toEqual({ from: 22, to: 3, players: 0 });
  week[4][23] = 1;
  expect(quietest(week)).toEqual({ from: 0, to: 3, players: 0 });
  // Not on a Friday it is still the longer one.
  expect(quietest(week, [1, 2])).toEqual({ from: 22, to: 3, players: 0 });
});

test("the quietest time knows when somebody is always there, and ignores hours the server was mostly off", () => {
  const week = flat(3);
  week.forEach((day) => (day[5] = 1));
  week.slice(1).forEach((day) => (day[9] = null));
  week[0][9] = 0;
  expect(quietest(week)).toEqual({ from: 5, to: 6, players: 1 });
  expect(quietest(flat(null))).toBeNull();
  expect(quietest(flat())).toBeNull();
});

test("a job gets the middle of the quietest stretch of its days", () => {
  const week = flat(1);
  for (const day of week) for (const hour of [2, 3, 4, 5, 6]) day[hour] = 0;
  for (let hour = 10; hour < 20; hour++) week[1][hour] = 0;
  expect(quietTime(week, [1, 2, 3])).toEqual({ time: "04:00", players: 0 });
  expect(quietTime(week, [2])).toEqual({ time: "15:00", players: 0 });
  // Nobody came on a Sunday: the rest of the week decides.
  week[6].fill(0);
  expect(quietTime(week, [7])).toEqual({ time: "04:00", players: 0 });
  expect(quietTime(flat(), [1])).toBeNull();
});

test("the sample fits its players and its log, and a helper gets none of it", async () => {
  const as = (name: string) => localStorage.setItem("specula-sample-session", name);
  as("mira");
  const { api, hands } = createSample();
  const { timeZone, hours } = await api.playHours("survival");
  expect([timeZone, hours.length, hours.at(-1)!.at + HOUR]).toEqual([BERLIN, HOURS_KEPT, hourStart(Date.now(), BERLIN)]);
  expect(hours.filter(({ players }) => players === null)).toHaveLength(7);
  expect(quietest(weekOf({ hours, timeZone }))).toMatchObject({ players: 0 });
  // Creative was stopped 19 hours ago.
  expect((await api.playHours("creative")).hours.slice(-18).every(({ players }) => players === null)).toBe(true);
  as("jonas");
  await expect(api.playHours("survival")).rejects.toThrow("Not allowed");
  await expect(api.playHours("creative")).rejects.toThrow("No server");
  as("admin");
  const id = hands.addServer({ name: "New", type: "Fabric", version: "26.4.1", memory: 2 });
  expect((await api.playHours(id)).hours).toEqual([]);
});

import { afterEach, expect, test, vi } from "vitest";

import { createHours } from "./api/sampleHours";
import type { Server } from "./api/types";
import { UPTIME_DAYS, uptimeDays, uptimeShare, type Watched } from "./uptime";

afterEach(() => vi.useRealTimers());

const BERLIN = "Europe/Berlin";
const at = (time: string) => Date.parse(time);
const span = (from: string, to: string) => ({ from: at(from), to: at(to) });
const watch = (patch: Partial<Watched> = {}): Watched => ({ since: 0, off: [], maintenance: [], unknown: [], ...patch });
const days = (patch: Partial<Watched>, now: string, zone = BERLIN) => uptimeDays(watch(patch), at(now), zone);
const day = (list: ReturnType<typeof days>, name: string) => list.find((one) => one.day === name);
const minutes = (on: number, off = 0, maintenance = 0) => ({ on, off, maintenance });

test("a day goes from midnight to midnight on the host's clock, and a stop over midnight counts on both", () => {
  // 22:30 to 00:30 in Berlin.
  const off = [span("2026-01-10T21:30:00Z", "2026-01-10T23:30:00Z")];
  const berlin = days({ off }, "2026-01-12T12:00:00Z");
  expect(berlin).toHaveLength(UPTIME_DAYS);
  expect([berlin[0].day, berlin.at(-1)!.day]).toEqual(["2025-10-15", "2026-01-12"]);
  expect(day(berlin, "2026-01-10")).toMatchObject(minutes(1350, 90));
  expect(day(berlin, "2026-01-11")).toMatchObject(minutes(1410, 30));
  expect(day(days({ off }, "2026-01-12T12:00:00Z", "UTC"), "2026-01-10")).toMatchObject(minutes(1320, 120));
});

test("the days on which the clock changes have 23 and 25 hours", () => {
  const list = days({}, "2026-04-02T12:00:00Z");
  expect(day(list, "2026-03-29")).toMatchObject(minutes(23 * 60));
  expect(day(list, "2026-03-28")).toMatchObject(minutes(24 * 60));
  expect(day(days({}, "2026-10-28T12:00:00Z"), "2026-10-25")).toMatchObject(minutes(25 * 60));
  // Off all day is 0 percent, however long it was.
  const off = days({ off: [span("2026-03-28T23:00:00Z", "2026-03-29T22:00:00Z")] }, "2026-04-02T12:00:00Z");
  expect(day(off, "2026-03-29")).toMatchObject(minutes(0, 23 * 60));
  // Lebanon skips midnight itself.
  expect(day(days({}, "2026-04-02T12:00:00Z", "Asia/Beirut"), "2026-03-29")).toMatchObject(minutes(23 * 60));
});

test("a new server and a gap are not measured, which is not the same as off", () => {
  const list = days({ since: at("2026-01-10T11:00:00Z"), unknown: [span("2026-01-10T23:00:00Z", "2026-01-11T17:00:00Z")], off: [span("2026-01-11T10:00:00Z", "2026-01-11T18:00:00Z")] }, "2026-01-12T12:00:00Z");
  expect(day(list, "2026-01-09")).toMatchObject(minutes(0));
  expect(day(list, "2026-01-10")).toMatchObject(minutes(12 * 60));
  // Only the hour after the gap is known.
  expect(day(list, "2026-01-11")).toMatchObject(minutes(5 * 60, 60));
  expect(uptimeShare(list.slice(0, -3))).toBeNull();
});

test("a running day counts up to now, also while the server is off", () => {
  const list = days({ off: [{ from: at("2026-01-12T11:00:00Z"), to: Infinity }] }, "2026-01-12T12:00:00Z");
  expect(list.at(-1)).toEqual({ day: "2026-01-12", ...minutes(12 * 60, 60) });
});

test("maintenance does not count, and says nothing about a stop in it", () => {
  const maintenance = [span("2026-01-10T08:00:00Z", "2026-01-10T12:00:00Z")];
  const quiet = days({ maintenance }, "2026-01-12T12:00:00Z");
  expect(day(quiet, "2026-01-10")).toMatchObject(minutes(20 * 60, 0, 4 * 60));
  expect(days({ maintenance, off: [span("2026-01-10T09:00:00Z", "2026-01-10T11:00:00Z")] }, "2026-01-12T12:00:00Z")).toEqual(quiet);
});

test("a share is only 100 when it was never off, and only 0 when it was never on", () => {
  const share = (on: number, off: number) => uptimeShare([{ on, off }]);
  expect([share(1440 * 90, 0), share(1440 * 90, 1), share(1, 1440 * 90), share(0, 5), share(0, 0), share(2, 1)]).toEqual([100, 99.9, 0.1, 0, null, 66.7]);
  const blink = days({ off: [{ from: at("2026-01-10T12:00:00Z"), to: at("2026-01-10T12:00:03Z") }] }, "2026-01-12T12:00:00Z");
  expect(uptimeShare(blink)).toBe(99.9);
});

test("a server that is removed and added again starts from nothing", () => {
  // A stop of a millisecond counts as a minute.
  vi.useFakeTimers({ toFake: ["Date"] });
  const server = { id: "survival", state: "online", since: Date.now() - 86_400_000, maintenance: null } as Server;
  const hours = createHours([server], BERLIN);
  const known = () => hours.uptime("survival").reduce((sum, one) => sum + one.on + one.off + one.maintenance, 0);
  expect(known()).toBeGreaterThan(1440 * 80);
  hours.forget("survival");
  expect(known()).toBe(0);
  hours.follow({ ...server, state: "offline" });
  expect(known()).toBe(0);
});

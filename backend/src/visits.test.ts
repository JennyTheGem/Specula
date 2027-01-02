import { expect, onTestFinished, test, vi } from "vitest";
import { buildApp } from "./app.ts";
import { LOOK } from "./playHours.ts";
import { filledApp } from "./testAccounts.ts";
import { testParts } from "./testParts.ts";
import { lastDays, VISITS_A_DAY } from "./visits.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse("2027-01-04T10:00:00Z");
const id = (name: string) => `${Buffer.from(name.padEnd(4)).toString("hex").slice(0, 8)}-0000-4000-8000-000000000000`;

/** Survival is online, on a clock of its own in UTC. */
async function filled(from = START) {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  vi.stubEnv("TZ", "UTC");
  onTestFinished(() => void (vi.useRealTimers(), vi.unstubAllEnvs()));
  let time = from;
  const clock = () => time;
  const all = await filledApp({ clock, steady: clock });
  const { db } = all.parts;
  let now = all as Pick<typeof all, "app" | "parts">;
  db.exec("UPDATE servers SET state = 'online' WHERE id = 'survival'");
  return {
    db,
    pass: (ms: number) => void (time += ms),
    /** Specula looks for what is old. */
    look: () => void vi.advanceTimersByTime(LOOK),
    /** The server says that these play. */
    says: (...names: string[]) => now.parts.sessions.change(() => now.parts.control.plays("survival", names.map((name) => ({ uuid: id(name), name })))),
    end: () => now.app.close(),
    begin() {
      const parts = testParts({ db, clock, steady: clock });
      now = { parts, app: buildApp(parts) };
    },
    /** Each visit in minutes from the start. */
    visits: () => db.prepare<[], [string, number, number]>("SELECT seenPlayers.name, since, until FROM visits JOIN seenPlayers USING (server, uuid) ORDER BY since, name").raw().all().map(([name, since, until]) => `${name} ${(since - from) / MINUTE} ${(until - from) / MINUTE}`),
    sums: () => db.prepare<[], [string, number, number]>("SELECT name, oldVisits, oldPlaytime FROM seenPlayers ORDER BY name").raw().all().map(([name, count, ms]) => `${name} ${count} ${ms / MINUTE}`),
  };
}

test("a visit begins when someone joins, goes on once a minute, and ends when they leave", async () => {
  const { says, pass, visits, db } = await filled();
  says("Alex");
  pass(30_000);
  says("Alex");
  expect(visits()).toEqual(["Alex 0 0"]);
  pass(30_000);
  says("Alex", "Kim");
  expect(visits()).toEqual(["Alex 0 1", "Kim 1 1"]);
  pass(30_000);
  says("Kim");
  expect(visits()).toEqual(["Alex 0 1.5", "Kim 1 1"]);
  // Back within a minute is another visit, and the one before stays as it was.
  pass(20_000);
  says("Alex", "Kim");
  pass(10_000);
  says();
  expect(visits()).toEqual(["Alex 0 1.5", "Kim 1 2", "Alex 1.8333333333333333 2"]);
  // Nothing else about them changed.
  expect(db.prepare("SELECT oldVisits, oldPlaytime FROM seenPlayers").raw().all()).toEqual([[0, 0], [0, 0]]);
});

test("a visit that was broken off by a crash of the server is at most a minute short", async () => {
  const { says, pass, visits, db } = await filled();
  says("Alex");
  for (let i = 0; i < 9; i++) {
    pass(20_000);
    says("Alex");
  }
  pass(50_000);
  // As serverControl.ts writes it.
  db.exec("UPDATE servers SET state = 'crashed', online = NULL");
  pass(HOUR);
  db.exec("UPDATE servers SET state = 'online'");
  says("Alex");
  expect(visits()).toEqual(["Alex 0 3", "Alex 63.833333333333336 63.833333333333336"]);
});

test("when Specula was off, who still plays goes on with the same visit, and who left meanwhile was there until they were last seen", async () => {
  const { says, pass, visits, end, begin } = await filled();
  says("Alex", "Kim");
  pass(5 * MINUTE);
  says("Alex", "Kim");
  await end();
  pass(3 * HOUR);
  begin();
  says("Alex");
  expect(visits()).toEqual(["Alex 0 185", "Kim 0 5"]);
});

test("who played already when this came gets a visit from when they joined", async () => {
  const { says, pass, visits, db } = await filled();
  says("Alex");
  db.exec("DELETE FROM visits");
  pass(MINUTE);
  says("Alex");
  expect(visits()).toEqual(["Alex 0 1"]);
});

test("a visit goes into the sums once the page does not show its last day any more", async () => {
  const { says, pass, visits, sums, look } = await filled();
  // Over midnight, 14 hours from the start.
  says("Alex");
  pass(13 * HOUR);
  says("Kim", "Alex");
  pass(MINUTE);
  says("Alex");
  pass(2 * HOUR);
  says("Alex");
  says();
  expect(visits()).toEqual(["Alex 0 901", "Kim 780 781"]);
  // The last minute of the 14th day, and the first of the 15th.
  pass(14 * DAY - 25 * HOUR - 2 * MINUTE);
  look();
  expect([visits().length, sums()]).toEqual([2, ["Alex 0 0", "Kim 0 0"]]);
  pass(MINUTE);
  look();
  expect([visits(), sums()]).toEqual([["Alex 0 901"], ["Alex 0 0", "Kim 1 1"]]);
  pass(DAY);
  look();
  look();
  expect([visits(), sums()]).toEqual([[], ["Alex 1 901", "Kim 1 1"]]);
});

test("it is done at the start of Specula too, and a visit that goes on counts once", async () => {
  const { says, pass, visits, sums, end, begin } = await filled();
  says("Alex", "Kim");
  pass(MINUTE);
  says("Alex");
  await end();
  pass(20 * DAY);
  begin();
  expect([visits(), sums()]).toEqual([["Alex 0 1"], ["Alex 0 0", "Kim 1 1"]]);
  says("Alex");
  expect([visits(), sums()]).toEqual([[`Alex 0 ${20 * 1440 + 1}`], ["Alex 0 0", "Kim 1 1"]]);
});

test("a clock that is set back loses and doubles nothing", async () => {
  const { says, pass, visits, sums, look } = await filled();
  says("Kim");
  pass(MINUTE);
  says("Alex");
  pass(16 * DAY);
  says("Alex");
  look();
  const before = [visits(), sums()];
  expect(before).toEqual([[`Alex 1 ${16 * 1440 + 1}`], ["Alex 0 0", "Kim 1 1"]]);
  pass(-16 * DAY);
  says("Alex");
  look();
  expect([visits(), sums()]).toEqual(before);
  pass(MINUTE);
  says();
  look();
  expect([visits(), sums()]).toEqual(before);
  // Later the days come again.
  pass(40 * DAY);
  look();
  expect([visits(), sums()]).toEqual([[], [`Alex 1 ${16 * 1440}`, "Kim 1 1"]]);
});

test("a full disk in the middle of it changes nothing, and the next look does all of it", async () => {
  const { says, pass, visits, sums, look, db } = await filled();
  says("Alex", "Kim");
  pass(MINUTE);
  says();
  pass(15 * DAY);
  db.exec("CREATE TRIGGER full BEFORE DELETE ON visits WHEN (SELECT count(*) FROM visits) = 1 BEGIN SELECT RAISE(ABORT, 'disk'); END");
  const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
  look();
  expect([visits().length, sums(), warn.mock.calls.length]).toEqual([2, ["Alex 0 0", "Kim 0 0"], 1]);
  db.exec("DROP TRIGGER full");
  look();
  expect([visits().length, sums()]).toEqual([0, ["Alex 1 1", "Kim 1 1"]]);
});

test("a server that invents players, or lets them come and go all the time, does not fill the database", async () => {
  const { says, pass, db } = await filled();
  const count = () => db.prepare("SELECT count(*) FROM visits").pluck().get();
  const names = Array.from({ length: 1100 }, (_, i) => i.toString(36).padStart(4, "0"));
  says(...names);
  // Who is over the limit of new players has none.
  expect(count()).toBe(1000);
  for (let i = 0; i < 12; i++) {
    says();
    pass(1000);
    says(...names);
  }
  expect(count()).toBe(VISITS_A_DAY);
  pass(2 * MINUTE);
  says(...names);
  expect(count()).toBe(VISITS_A_DAY);
});

test.each([
  ["Europe/Berlin", "2027-03-29T10:00:00Z", ["2027-03-27 2027-03-26T23:00", "2027-03-28 2027-03-27T23:00", "2027-03-29 2027-03-28T22:00"]],
  ["Europe/Berlin", "2026-10-26T10:00:00Z", ["2026-10-24 2026-10-23T22:00", "2026-10-25 2026-10-24T22:00", "2026-10-26 2026-10-25T23:00"]],
  // Midnight is skipped, and the day begins at 1.
  ["America/Havana", "2027-03-15T12:00:00Z", ["2027-03-13 2027-03-13T05:00", "2027-03-14 2027-03-14T05:00", "2027-03-15 2027-03-15T04:00"]],
  // Midnight comes twice, and the first one counts.
  ["America/Havana", "2026-11-02T12:00:00Z", ["2026-10-31 2026-10-31T04:00", "2026-11-01 2026-11-01T04:00", "2026-11-02 2026-11-02T05:00"]],
  ["Asia/Kolkata", "2027-01-04T18:30:00Z", ["2027-01-03 2027-01-02T18:30", "2027-01-04 2027-01-03T18:30", "2027-01-05 2027-01-04T18:30"]],
])("the days in %s before %s begin at their midnight there", (zone, now, days) => {
  expect(lastDays(Date.parse(now), zone, 3).map(({ day, from }) => `${day} ${new Date(from).toISOString().slice(0, 16)}`)).toEqual(days);
});

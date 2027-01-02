import { expect, onTestFinished, test, vi } from "vitest";
import { HOURS_KEPT, type PlayHours } from "../../shared/playHours.ts";
import { buildApp } from "./app.ts";
import { LOOK, timeZoneHere } from "./playHours.ts";
import { filledApp } from "./testAccounts.ts";
import { testParts } from "./testParts.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse("2027-01-04T10:00:00Z");

/** The filled app on a clock of its own, in a time zone. Nobody has started a server yet. */
async function filled(from = START, zone = "UTC") {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const before = process.env.TZ;
  process.env.TZ = zone;
  onTestFinished(() => {
    vi.useRealTimers();
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });
  let time = from;
  const clock = () => time;
  const all = await filledApp({ clock, steady: clock });
  const { db } = all.parts;
  let now = all as Pick<typeof all, "app" | "parts">;
  const page = all.open();
  await page.signIn("olivia");
  return {
    ...all,
    page,
    /** Time passes, and then Specula looks. */
    pass(ms: number) {
      time += ms;
      vi.advanceTimersByTime(LOOK);
    },
    jump: (ms: number) => void (time += ms),
    state: (state: string) => void db.prepare("UPDATE servers SET state = ? WHERE id = 'survival'").run(state),
    /** The server says that so many play. */
    play: (players: number) => now.parts.sessions.change(() => now.parts.control.plays("survival", Array.from({ length: players }, (_, i) => ({ uuid: `${i}`.padEnd(36, "0"), name: `Player${i}` })))),
    end: () => now.app.close(),
    begin() {
      const parts = testParts({ db, clock, steady: clock });
      now = { parts, app: buildApp(parts) };
    },
    /** Each row as its time and players. */
    rows: (server = "survival") => db.prepare<[string], [number, number | null]>("SELECT at, players FROM playHours WHERE server = ? ORDER BY at").raw().all(server).map(([at, players]) => `${new Date(at).toISOString().slice(5, 16)} ${players ?? "off"}`),
    ask: async (server = "survival", who = page) => who.call("GET", `/api/servers/${server}/playHours`),
  };
}

test("each hour keeps the most players at once, and the one that runs is not in the answer yet", async () => {
  const { state, play, pass, jump, ask, rows } = await filled();
  state("online");
  for (const hour of [[1, 2, 0], [5, 4], [3]]) {
    for (const players of hour) {
      play(players);
      pass(10 * MINUTE);
    }
    jump(HOUR - hour.length * 10 * MINUTE);
  }
  // Whoever is still there counts once the server says so.
  expect(rows()).toEqual(["01-04T10:00 2", "01-04T11:00 5", "01-04T12:00 3"]);
  play(1);
  const hours = [2, 5, 3].map((players, i) => ({ at: START + i * HOUR, players }));
  expect(await ask()).toEqual([200, { timeZone: "UTC", hours }]);
  pass(HOUR);
  expect(((await ask())[1] as PlayHours).hours).toEqual([...hours, { at: START + 3 * HOUR, players: 1 }]);
});

test("an hour is off only when the server was seen off or crashed in it and never online", async () => {
  const { state, play, pass, rows } = await filled(START + 5 * MINUTE);
  // Off from the start of Specula on.
  expect(rows()).toEqual(["01-04T10:00 off"]);
  pass(HOUR);
  pass(30 * MINUTE);
  state("online");
  play(0);
  pass(MINUTE);
  state("crashed");
  pass(HOUR);
  // On for the last minute.
  pass(22 * MINUTE);
  play(2);
  state("offline");
  pass(0);
  for (const moving of ["starting", "stopping"]) {
    pass(HOUR);
    state(moving);
  }
  pass(HOUR);
  expect(rows()).toEqual(["01-04T10:00 off", "01-04T11:00 0", "01-04T12:00 2", "01-04T13:00 off"]);
});

test("a server that was online but never said who plays has no row, also when it was off or crashed in that hour too", async () => {
  const { state, pass, rows } = await filled();
  pass(MINUTE);
  state("online");
  pass(MINUTE);
  expect(rows()).toEqual([]);
  state("crashed");
  pass(MINUTE);
  expect(rows()).toEqual([]);
  pass(HOUR);
  expect(rows()).toEqual(["01-04T11:00 off"]);
});

test("hours without Specula have no row, and a start in the same hour loses nothing and makes nothing smaller", async () => {
  const { state, play, pass, jump, begin, end, rows } = await filled();
  state("online");
  play(3);
  await end();
  jump(MINUTE);
  begin();
  play(1);
  pass(MINUTE);
  await end();
  begin();
  expect(rows()).toEqual(["01-04T10:00 3"]);
  await end();
  // A timer that still runs would note it.
  state("offline");
  pass(3 * HOUR);
  expect(rows()).toEqual(["01-04T10:00 3"]);
  // What was saved as online then ended while Specula was off.
  state("online");
  begin();
  state("offline");
  pass(0);
  expect(rows()).toEqual(["01-04T10:00 3", "01-04T13:00 off"]);
  await end();
});

test("the night the clock goes back and the one it goes ahead lose no hour", async () => {
  const { state, play, pass, jump, ask, rows } = await filled(Date.parse("2026-10-24T23:00:00Z"), "Europe/Berlin");
  state("online");
  const night = () => {
    for (const players of [4, 3, 2, 1]) {
      play(players);
      pass(HOUR);
    }
  };
  night();
  expect(rows()).toEqual(["10-24T23:00 4", "10-25T00:00 3", "10-25T01:00 2", "10-25T02:00 1"]);
  const [, { timeZone, hours }] = (await ask()) as [number, PlayHours];
  expect([timeZone, hours.length]).toEqual(["Europe/Berlin", 4]);
  jump(Date.parse("2027-03-27T23:00:00Z") - Date.parse("2026-10-25T03:00:00Z"));
  night();
  expect(rows()).toEqual(["03-27T23:00 4", "03-28T00:00 3", "03-28T01:00 2", "03-28T02:00 1"]);
});

test("in a zone with half an hour the hour begins on the clock there", async () => {
  const { state, play, pass, rows, ask } = await filled(START + 29 * MINUTE, "Asia/Kolkata");
  state("online");
  play(1);
  pass(MINUTE);
  play(2);
  expect(rows()).toEqual(["01-04T09:30 1", "01-04T10:30 2"]);
  expect((await ask())[1]).toMatchObject({ hours: [{ at: START - 30 * MINUTE, players: 1 }] });
});

test.each(["UTC+3", "GMT+3:30:15"])("a time zone that has no name counts as UTC: %s", async (zone) => {
  const { state, play, pass, rows, ask } = await filled(START, zone);
  state("online");
  play(2);
  expect(rows()).toEqual(["01-04T10:00 2"]);
  pass(HOUR);
  expect(await ask()).toEqual([200, { timeZone: "UTC", hours: [{ at: START, players: 2 }] }]);
});

test("no name from Node for the time zone is UTC, also when asked again", () => {
  // Node on Linux with TZ=UTC+3.
  const none = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({} as Intl.ResolvedDateTimeFormatOptions);
  onTestFinished(() => none.mockRestore());
  expect([timeZoneHere(), timeZoneHere()]).toEqual(["UTC", "UTC"]);
});

test("rows go after 8 days and the answer has the last 7, and those from a clock that was ahead go too", async () => {
  const { state, play, pass, parts, page, rows, ask } = await filled();
  state("online");
  play(7);
  const write = parts.db.prepare("INSERT INTO playHours VALUES ('survival', ?, 1)");
  for (let i = 1; i < 8 * 24; i++) write.run(START + i * HOUR);
  pass(8 * DAY);
  await page.signIn("olivia");
  const [, { hours }] = (await ask()) as [number, PlayHours];
  expect([hours.length, hours[0].at]).toEqual([HOURS_KEPT, START + 8 * DAY - HOURS_KEPT * HOUR]);
  expect(rows()[0]).toBe("01-04T10:00 7");
  // From before the computer got another time zone.
  write.run(START + 8 * DAY - 1.5 * HOUR);
  expect(((await ask())[1] as PlayHours).hours).toHaveLength(HOURS_KEPT);
  pass(DAY);
  expect(rows()[0]).toBe("01-05T10:00 1");
  play(2);
  pass(-2 * HOUR);
  expect(rows().at(-1)).toBe("01-12T09:00 1");
});

test("nothing is written while the number stays the same", async () => {
  const { state, play, pass, parts } = await filled();
  state("online");
  play(2);
  const written = () => parts.db.prepare("SELECT total_changes()").pluck().get();
  const before = written();
  for (let i = 0; i < 5; i++) {
    play(2);
    pass(5000);
  }
  expect(written()).toBe(before);
  play(3);
  expect(written()).toBeGreaterThan(before as number);
});

test("a write that fails is tried again in the next round", async () => {
  const { pass, parts, rows } = await filled();
  const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
  onTestFinished(() => warn.mockRestore());
  parts.db.exec("CREATE TRIGGER full BEFORE INSERT ON playHours BEGIN SELECT raise(ABORT, 'disk full'); END");
  pass(HOUR);
  expect([rows().length, warn.mock.calls.length]).toEqual([1, 1]);
  parts.db.exec("DROP TRIGGER full");
  pass(MINUTE);
  expect(rows()).toEqual(["01-04T10:00 off", "01-04T11:00 off"]);
  // Specula ends, and its timer only later.
  parts.db.close();
  pass(MINUTE);
  expect(warn).toHaveBeenCalledTimes(1);
});

test("only who has the right for players on that server gets it, and a removed one has nothing any more", async () => {
  const { open, fill, ask, play, pass, parts, rows } = await filled();
  await fill.account("nora", { roles: { creative: "moderator" } });
  const as = async (name: string) => {
    const page = open();
    await page.signIn(name);
    return page;
  };
  const [mira, jonas, nora] = [await as("mira"), await as("jonas"), await as("nora")];
  const refused = (error: string) => ({ error });
  expect((await ask("survival", mira))[0]).toBe(200);
  expect(await ask("survival", jonas)).toEqual([403, refused("forbidden")]);
  expect(await ask("survival", open())).toEqual([401, refused("signedOut")]);
  // One they cannot see answers as one that is not there.
  for (const [server, page] of [["survival", nora], ["creative", mira], ["nowhere", mira], ["old", mira], ["old", undefined]] as const) expect([server, await ask(server, page)]).toEqual([server, [404, refused("unknown")]]);
  await parts.control.remove("survival", () => ({ name: "olivia" }) as never);
  // An answer that was on its way.
  play(4);
  pass(HOUR);
  expect([rows(), rows("old"), (await ask())[0]]).toEqual([[], [], 404]);
});

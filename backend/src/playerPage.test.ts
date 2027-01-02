import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import type { Activity, ActivityPage, Deed } from "../../shared/activity.ts";
import type { PlayerInfo } from "../../shared/playerPage.ts";
import { openDb } from "./db.ts";
import { forgetServer } from "./forgetServer.ts";
import { filledApp } from "./testAccounts.ts";
import { filled as withGame } from "./testGame.ts";
import { testFolder } from "./testParts.ts";

/** What a test does before a file is read. */
const files = vi.hoisted(() => ({ read: async () => {} }));
vi.mock("./serverFiles.ts", async (load) => {
  const real = await load<typeof import("./serverFiles.ts")>();
  const serverFiles: typeof real.serverFiles = (...given) => {
    const all = real.serverFiles(...given);
    return { ...all, readMap: async (...what) => (await files.read(), all.readMap(...what)) };
  };
  return { ...real, serverFiles };
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse("2027-01-04T10:00:00Z");
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const [FOX, TOM, LENA, KIM] = [1, 2, 3, 4].map(id);
type One = [uuid: string, name: string];

/** Survival is online, on a clock of its own. */
async function filled({ from = START, zone = "UTC" } = {}) {
  vi.stubEnv("TZ", zone);
  onTestFinished(() => void vi.unstubAllEnvs());
  let time = from;
  const clock = () => time;
  const dataDir = testFolder();
  const all = await filledApp({ clock, steady: clock, config: { dataDir } });
  const { parts, fill, ids } = all;
  const { db, log, control, sessions } = parts;
  db.exec("UPDATE servers SET state = 'online' WHERE id = 'survival'");
  await fill.account("nina", { roles: { creative: "admin" } });
  const pages = new Map<string, ReturnType<typeof all.open>>();
  const as = async (who: string) => {
    if (!pages.has(who)) pages.set(who, all.open());
    const page = pages.get(who)!;
    if (!page.cookies.size) await page.signIn(who);
    return page;
  };
  return {
    ...all, db, as,
    pass: (ms: number) => void (time += ms),
    says: (...players: One[]) => sessions.change(() => control.plays("survival", players.map(([uuid, name]) => ({ uuid, name })))),
    ask: async (name: string, who = "mira") => (await as(who)).call("GET", `/api/servers/survival/players/${encodeURIComponent(name)}`) as unknown as Promise<[number, PlayerInfo | null]>,
    did: (deed: Deed, uuid?: string, by: "mira" | "adam" | "server" = "mira") => log.add(by === "server" ? by : { id: ids[by], name: by }, deed, "survival", uuid),
    list: ([uuid, name]: One) => void db.prepare("INSERT INTO whitelist VALUES ('survival', ?, ?)").run(uuid, name),
    ban: ([uuid, name]: One, until: number | null = null) => void db.prepare("INSERT INTO bans (server, uuid, name, reason, source, until) VALUES ('survival', ?, ?, 'a secret reason', 'Rcon', ?)").run(uuid, name, until),
    request: ([uuid, name]: One, discord: string | null = null) => void db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', ?, ?, ?, ?, ?)").run(uuid, name, discord, discord, time),
    /** A file of Minecraft. */
    counts(uuid: string, content: unknown) {
      const folder = join(dataDir, "servers", "survival", "world", "stats");
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `${uuid}.json`), typeof content === "string" ? content : JSON.stringify(content));
    },
  };
}
const custom = (values: object) => ({ stats: { "minecraft:custom": values }, DataVersion: 1 });
const days = (played: PlayerInfo["played"]) => played!.days.filter(({ playtime }) => playtime > 0).map(({ day, playtime }) => `${day} ${playtime / MINUTE}`);

test("a helper gets who plays or asks to join, and the same nothing for everyone else", async () => {
  const { ask, as, says, list, ban, request, did, db, open } = await filled();
  says([LENA, "lena_baut"], [FOX, "Mossfox"]);
  says([FOX, "Mossfox"]);
  did({ kind: "kicked", player: "Mossfox", reason: "" }, FOX);
  list([FOX, "Mossfox"]);
  db.prepare("INSERT INTO discordNames VALUES ('survival', ?, 'Mossfox', '1', 'mo.ss')").run(FOX);
  request([TOM, "TinkerTom"], "tinker");
  request([KIM, "Kim"]);
  list([id(5), "Waldkauz"]);
  ban([id(6), "Griefel"]);
  db.prepare("INSERT INTO operators VALUES ('survival', ?, 'Igelfrau')").run(id(7));

  const now = expect.objectContaining({ firstSeen: START, visits: 1 });
  expect(await ask("mossfox", "jonas")).toEqual([200, { name: "Mossfox", played: now }]);
  expect(await ask("TinkerTom", "jonas")).toEqual([200, { name: "TinkerTom", discord: "tinker", played: null }]);
  expect(await ask("Kim", "jonas")).toEqual([200, { name: "Kim", played: null }]);
  const answers = [];
  for (const name of ["lena_baut", "Waldkauz", "Griefel", "Igelfrau", "Nobody_1", id(5), "@a", "__proto__", "x".repeat(300)]) {
    const { statusCode, headers, body } = await (await as("jonas")).send("GET", `/api/servers/survival/players/${name}`);
    answers.push(JSON.stringify([statusCode, { ...headers, date: "" }, body]));
  }
  expect([answers[0].endsWith(',"null"]'), new Set(answers).size]).toEqual([true, 1]);

  // With the right for players there is a page for each, an operator is only known to who manages the server.
  const names = ["lena_baut", "Waldkauz", "Griefel", "Igelfrau", "Nobody_1"];
  const has = async (who: string) => (await Promise.all(names.map((name) => ask(name, who)))).map(([, page]) => page?.name ?? null);
  expect(await has("mira")).toEqual(["lena_baut", "Waldkauz", "Griefel", null, null]);
  expect(await has("adam")).toEqual(["lena_baut", "Waldkauz", "Griefel", "Igelfrau", null]);
  expect(await ask("Mossfox")).toEqual([200, { name: "Mossfox", discord: "mo.ss", played: now, listed: null, marks: [{ action: "kick", at: START, by: "mira", reason: "" }] }]);
  expect(await ask("TinkerTom")).toEqual([200, { name: "TinkerTom", discord: "tinker", played: null, listed: null, marks: [] }]);
  expect(await ask("Mossfox", "nina")).toEqual([404, { error: "unknown" }]);
  expect(await open().call("GET", "/api/servers/survival/players/Mossfox")).toEqual([401, { error: "signedOut" }]);
});

test("playtime goes to the days it was on, a visit that runs counts until now, and older ones count in the sums", async () => {
  const { ask, says, pass, db } = await filled({ from: START - 2 * HOUR });
  says([FOX, "Mossfox"]);
  pass(15 * HOUR);
  says([FOX, "Mossfox"]);
  says();
  pass(2 * HOUR);
  says([FOX, "Mossfox"]);
  pass(50_000);
  const [, page] = await ask("Mossfox");
  expect([days(page!.played), page!.played!.days.length, page!.played!.days.at(-1)!.day]).toEqual([["2027-01-04 900", `2027-01-05 ${50 / 60}`], 14, "2027-01-05"]);
  expect(page!.played).toMatchObject({ firstSeen: START - 2 * HOUR, lastSeen: START + 15 * HOUR + 50_000, visits: 2, playtime: 15 * HOUR + 50_000, deaths: null, mobs: null, blocks: null, distance: null });
  db.exec("UPDATE seenPlayers SET oldVisits = 7, oldPlaytime = 1000");
  expect((await ask("Mossfox"))[1]!.played).toMatchObject({ visits: 9, playtime: 15 * HOUR + 51_000 });
  says();
  pass(HOUR);
  expect((await ask("Mossfox"))[1]!.played!.lastSeen).toBe(START + 15 * HOUR + 50_000);
});

test("over midnight, and in the nights the clock changes, each day has what was played on it there", async () => {
  // 23:00 to 4:00 there, once with the hour from 2 to 3 missing and once with it twice.
  for (const [from, hours, want] of [["2027-03-27T22:00:00Z", 4, ["2027-03-27 60", "2027-03-28 180"]], ["2026-10-24T21:00:00Z", 6, ["2026-10-24 60", "2026-10-25 300"]]] as const) {
    const { ask, says, pass } = await filled({ from: Date.parse(from), zone: "Europe/Berlin" });
    says([FOX, "Mossfox"]);
    pass(hours * HOUR);
    expect(days((await ask("Mossfox"))[1]!.played)).toEqual(want);
  }
});

test("who was seen before Specula noted visits has no numbers that nobody counted, and who is over the limit counts while they play", async () => {
  const { ask, says, pass, db, counts } = await filled();
  db.prepare("INSERT INTO seenPlayers (server, uuid, name, firstSeen, lastSeen) VALUES ('survival', ?, 'Mossfox', 5, 9)").run(FOX);
  expect((await ask("Mossfox"))[1]!.played).toMatchObject({ firstSeen: 5, lastSeen: 9, visits: null, playtime: null });
  counts(FOX, custom({ "minecraft:play_time": 72_000, "minecraft:deaths": 3 }));
  pass(MINUTE);
  expect((await ask("Mossfox"))[1]!.played).toMatchObject({ visits: null, playtime: HOUR, deaths: 3 });
  counts(FOX, "{");
  pass(MINUTE);
  const now = START + 2 * MINUTE;
  says([FOX, "Mossfox"], [TOM, "TinkerTom"]);
  db.exec("DELETE FROM visits; DELETE FROM seenPlayers WHERE name = 'TinkerTom'");
  pass(MINUTE);
  for (const [name, firstSeen] of [["Mossfox", 5], ["TinkerTom", now]] as const) expect((await ask(name))[1]!.played).toMatchObject({ firstSeen, lastSeen: now + MINUTE, visits: 1, playtime: MINUTE });
});

test("the numbers of Minecraft's own file count, and a bad one is none, within a second", async () => {
  const { ask, says, pass, counts } = await filled();
  says([FOX, "Mossfox"]);
  counts(FOX, custom({ "minecraft:play_time": 72_000, "minecraft:deaths": 3, "minecraft:mob_kills": 4, "minecraft:walk_one_cm": 1000 }));
  expect((await ask("Mossfox"))[1]!.played).toMatchObject({ playtime: HOUR, deaths: 3, mobs: 4, blocks: 0, distance: 10 });
  // It is written only now and then, so what was seen can be more.
  pass(2 * HOUR);
  expect((await ask("Mossfox"))[1]!.played).toMatchObject({ playtime: 2 * HOUR, deaths: 3 });
  for (const bad of ["{", "[".repeat(1_000_000), " ".repeat(2_000_000), '{"__proto__":{"stats":{}}}', custom({ "minecraft:deaths": -1 }), custom({ "minecraft:deaths": 1e300 })]) {
    counts(FOX, bad);
    pass(MINUTE);
    const began = performance.now();
    const [status, page] = await ask("Mossfox");
    expect([status, page!.played!.deaths, page!.played!.distance, page!.played!.playtime! > 0]).toEqual([200, null, null, true]);
    expect(performance.now() - began).toBeLessThan(1000);
  }
});

test("whoever loses the right while the file is read gets no more than they may now", async () => {
  onTestFinished(() => void (files.read = async () => {}));
  const during = async (happens: (all: Awaited<ReturnType<typeof filled>>) => unknown) => {
    const all = await filled();
    all.says([FOX, "Mossfox"]);
    all.did({ kind: "kicked", player: "Mossfox", reason: "a secret reason" }, FOX);
    await all.as("mira");
    let reads = 0;
    files.read = async () => void (reads++ === 0 && (await happens(all)));
    const answer = await all.ask("Mossfox");
    expect(reads).toBeGreaterThan(0);
    return answer;
  };
  const played = expect.objectContaining({ visits: 1 });
  expect(await during(() => {})).toEqual([200, expect.objectContaining({ name: "Mossfox", marks: [expect.objectContaining({ reason: "a secret reason" })] })]);
  expect(await during(({ db }) => db.exec("UPDATE roles SET role = 'helper'"))).toEqual([200, { name: "Mossfox", played }]);
  expect(await during(({ db, says }) => (says(), db.exec("UPDATE roles SET role = 'helper'")))).toEqual([200, null]);
  expect(await during(({ db }) => db.exec("DELETE FROM roles"))).toEqual([404, { error: "unknown" }]);
  expect(await during(async ({ as }) => (await as("mira")).send("DELETE", "/api/session"))).toEqual([401, { error: "signedOut" }]);
  expect(await during(({ db, parts }) => parts.sessions.change(() => forgetServer(db, "survival", START)))).toEqual([404, { error: "unknown" }]);
});

test("no question reads every entry of the server, or a whole list to find a name", async () => {
  const db = openDb(":memory:");
  const prepare = vi.spyOn(Object.getPrototypeOf(db) as typeof db, "prepare");
  onTestFinished(() => (prepare.mockRestore(), void db.close()));
  await filled();
  const plansOf = (has: RegExp) => [...new Set(prepare.mock.calls.map(([sql]) => sql).filter((sql) => has.test(sql)))].map((sql) => db.prepare<object, { detail: string }>(`EXPLAIN QUERY PLAN ${sql}`).all({ server: "", name: "", uuid: "", since: 0 }).map(({ detail }) => detail));
  const plans = plansOf(/FROM activity WHERE server = @server/).map(([first]) => first);
  const byKind = "SEARCH activity USING INDEX activityByKind (server=? AND kind=?)";
  expect(plans).toEqual(["SEARCH activity USING INDEX activityByPlayerName (server=? AND <expr>=?)", byKind, byKind]);
  const finds = plansOf(/^SELECT uuid FROM (?!joinRequests).* @name/);
  expect(finds).toHaveLength(6);
  expect(finds.flat().filter((detail) => /^SCAN|\(server=\?\)/.test(detail))).toEqual([]);
});

test("everything stays with a player who changed their name, and whoever has the old one now gets none of it", async () => {
  const { ask, says, pass, did, ban, list, db } = await filled();
  says([FOX, "OldFox"]);
  did({ kind: "listed", player: "OldFox" }, FOX, "adam");
  did({ kind: "kicked", player: "OldFox", reason: "one" }, FOX);
  pass(MINUTE);
  did({ kind: "banned", player: "OldFox", reason: "two" }, FOX);
  ban([FOX, "OldFox"]);
  // The old name still leads to them.
  says([FOX, "NewFox"]);
  for (const name of ["NewFox", "oldfox"]) expect((await ask(name))[1]).toMatchObject({ name: "NewFox", marks: [{ action: "ban", reason: "two", until: null, lifted: null }, { action: "kick", reason: "one" }] });
  // Also once only the log still knows it.
  db.exec("DELETE FROM bans");
  expect((await ask("oldfox"))[1]!.name).toBe("NewFox");
  // Until someone else has it.
  says([TOM, "OldFox"]);
  list([TOM, "OldFox"]);
  expect((await ask("OldFox"))[1]).toMatchObject({ name: "OldFox", played: { firstSeen: START + MINUTE }, listed: null, marks: [] });
  expect((await ask("NewFox"))[1]).toMatchObject({ name: "NewFox", marks: [{ reason: "two" }, { reason: "one" }] });
});

test("of two with one name the one who plays counts, else the one who was there last, and a name that leads to someone else is not shown", async () => {
  const { ask, says, pass, ban, list } = await filled();
  says([FOX, "Mossfox"]);
  pass(MINUTE);
  says([TOM, "Mossfox"]);
  pass(MINUTE);
  says([LENA, "mossfox"], [TOM, "Mossfox"]);
  const firstSeen = async (name: string) => (await ask(name))[1]!.played!.firstSeen - START;
  expect([await firstSeen("Mossfox"), await firstSeen("mossfox")]).toEqual([MINUTE, 2 * MINUTE]);
  says();
  pass(MINUTE);
  says([FOX, "Mossfox"]);
  expect([await firstSeen("mossfox")]).toEqual([0]);
  says();
  expect([await firstSeen("Mossfox")]).toEqual([0]);
  // The second one was banned under another name. A button on their page would kick the first.
  ban([TOM, "TinkerTom"]);
  expect((await ask("TinkerTom"))[1]).toMatchObject({ name: "TinkerTom", played: { firstSeen: START + MINUTE } });
  list([KIM, "@a"]);
  expect([(await ask(KIM))[1]!.name, (await ask(KIM.toUpperCase()))[1]!.name]).toEqual([KIM, KIM]);
});

test("with a name that Mojang gave meanwhile the page has that one, and what is pressed there never hits a stranger with the old one", async () => {
  const { as, db, players } = await withGame();
  const mira = await as("mira");
  const at = "/api/servers/survival";
  const ids = (list: string) => db.prepare(`SELECT uuid, name FROM ${list}`).raw().all();
  const page = async (name: string) => (await mira.call("GET", `${at}/players/${name}`))[1] as PlayerInfo | null;
  const seen = (uuid: string, name: string) => db.prepare("INSERT INTO seenPlayers (server, uuid, name, firstSeen, lastSeen) VALUES ('survival', ?, ?, 1, 2)").run(uuid, name);
  const press = async (path: string, body?: object) => expect((await mira.call("PUT", at + path, body))[0]).toBe(204);
  const ban = { reason: "", lasts: HOUR, inDiscord: null };
  players.clear();
  for (const [uuid, was, now, stranger] of [[FOX, "Staley", "Freshy", 6], [TOM, "Hazel", "Willow", 7]] as const) {
    seen(uuid, was);
    players.set(now.toLowerCase(), { uuid, name: now });
    players.set(was.toLowerCase(), { uuid: id(stranger), name: was });
  }

  await press("/whitelist/Freshy");
  for (const name of ["Freshy", "staley"]) expect(await page(name)).toMatchObject({ name: "Freshy", listed: { by: "mira" } });
  await press("/bans/Freshy?page=1", ban);
  expect(ids("bans")).toEqual([[FOX, "Freshy"]]);

  // Nobody has asked for this one so far.
  expect((await page("Hazel"))!.name).toBe("Hazel");
  await press("/whitelist/Hazel?page=1");
  expect(ids("whitelist")).toEqual([[FOX, "Freshy"], [TOM, "Willow"]]);
  await press("/whitelist/Hazel?page=1");
  expect(await page("hazel")).toMatchObject({ name: "Willow", listed: { by: "mira" } });
  db.exec("UPDATE seenPlayers SET name = 'Hazel' WHERE name = 'Willow'");
  await press("/bans/Hazel?page=1", ban);
  expect(ids("bans").map((row) => (row as string[])[0]).sort()).toEqual([FOX, TOM]);
  // Typed somewhere else it is whoever has the name today.
  await press("/whitelist/Staley");
  expect(ids("whitelist").at(-1)).toEqual([id(6), "Staley"]);
  // That one has the old address now.
  expect(await page("staley")).toMatchObject({ name: "Staley", played: null });
});

test("whether they are on a list goes by their id, and the page gets what the list calls them", async () => {
  const { ask, says, list, ban, request, db } = await filled();
  const has = async (name: string, who = "mira") => (await ask(name, who))[1]!.as;
  const op = ([uuid, name]: One) => void db.prepare("INSERT INTO operators VALUES ('survival', ?, ?)").run(uuid, name);
  says([FOX, "Mossfox"]);
  expect(await has("Mossfox", "adam")).toBeUndefined();
  // Someone else who was called that.
  ban([TOM, "mossfox"]);
  list([TOM, "mossfox"]);
  op([TOM, "mossfox"]);
  expect(await has("Mossfox")).toEqual({ whitelist: null, banned: null });
  expect(await has("Mossfox", "adam")).toEqual({ whitelist: null, banned: null, operators: null });
  expect((await ask("Mossfox"))[1]).toMatchObject({ listed: null, marks: [] });
  // Both: of two with one name the list shows the older one by the id.
  list([FOX, "Mossfox"]);
  op([FOX, "OldFox"]);
  expect(await has("Mossfox", "adam")).toEqual({ banned: null, operators: "OldFox" });
  says([TOM, "TinkerTom"]);
  expect(await has("TinkerTom")).toEqual({ whitelist: TOM, banned: "mossfox" });
  // A helper hears nothing of it.
  request([TOM, "TinkerTom"]);
  expect(await has("TinkerTom", "jonas")).toBeUndefined();
});

test("each ban says how it ended, the running one until when, and nothing is made up", async () => {
  const { ask, did, pass, ban, db } = await filled();
  const marks = async () => (await ask("Mossfox"))[1]!.marks!.map(({ action, at, by, reason, ...more }) => `${action} ${(at - START) / MINUTE} ${by} ${reason} ${JSON.stringify(more)}`);
  const bans = (reason: string, lasts?: number) => did({ kind: "banned", player: "Mossfox", reason, ...(lasts && { lasts }) }, FOX);
  bans("one", HOUR);
  pass(MINUTE);
  did({ kind: "banEnded", player: "Mossfox" }, FOX, "server");
  pass(MINUTE);
  bans("two");
  pass(MINUTE);
  did({ kind: "unbanned", player: "Mossfox" }, FOX, "adam");
  pass(MINUTE);
  bans("three", HOUR);
  pass(MINUTE);
  // Another end takes its place.
  bans("four", DAY);
  ban([FOX, "Mossfox"], START + DAY);
  const before = ["ban 2 mira two " + JSON.stringify({ lifted: { at: START + 3 * MINUTE, by: "adam" } }), "ban 0 mira one " + JSON.stringify({ lifted: { at: START + MINUTE, by: null } })];
  expect(await marks()).toEqual([`ban 5 mira four {"until":${START + DAY},"lifted":null}`, "ban 4 mira three {}", ...before]);
  // Lifted in the game, where nobody writes it down.
  db.exec("DELETE FROM bans");
  const open = ["ban 5 mira four {}", "ban 4 mira three {}", ...before];
  expect(await marks()).toEqual(open);
  // Banned again there: that one runs, not the one of the log.
  ban([FOX, "Mossfox"]);
  const at = START + 5 * MINUTE;
  db.prepare("UPDATE bans SET created = ?").run(at + 1000);
  expect(await marks()).toEqual(open);
  const runs = (until: number | null) => [`ban 5 mira four {"until":${until},"lifted":null}`, ...open.slice(1)];
  db.prepare("UPDATE bans SET created = ?").run(at);
  expect(await marks()).toEqual(runs(null));
  // Only Specula gives an end, also when the clock of the game is ahead.
  db.prepare("UPDATE bans SET created = ?, until = ?").run(at + 1000, START + DAY);
  expect(await marks()).toEqual(runs(START + DAY));
  db.exec("DELETE FROM bans");
  for (let i = 0; i < 60; i++) did({ kind: "kicked", player: "Mossfox", reason: `${i}` }, FOX);
  const all = await marks();
  expect([all.length, all[0], all[49]]).toEqual([50, "kick 5 mira 59 {}", "kick 5 mira 10 {}"]);
});

test("since when they are on the whitelist is the newest entry after they were off it", async () => {
  const { ask, did, pass, list, db } = await filled();
  const listed = async () => (await ask("Mossfox"))[1]!.listed;
  list([FOX, "Mossfox"]);
  // Added in the game.
  expect(await listed()).toBeNull();
  did({ kind: "listed", player: "Mossfox" }, FOX);
  expect(await listed()).toEqual({ at: START, by: "mira" });
  pass(MINUTE);
  did({ kind: "banned", player: "Mossfox", reason: "", lasts: HOUR }, FOX);
  expect(await listed()).toEqual({ at: START, by: "mira" });
  did({ kind: "joinedByLink", player: "Mossfox", account: "adam" }, FOX, "server");
  expect(await listed()).toEqual({ at: START + MINUTE, by: "adam", link: true });
  // A ban without an end takes them off.
  for (const gone of [{ kind: "unlisted", player: "Mossfox" }, { kind: "banned", player: "Mossfox", reason: "" }] as const) {
    did(gone, FOX);
    expect(await listed()).toBeNull();
    did({ kind: "accepted", player: "Mossfox" }, FOX, "adam");
    expect(await listed()).toEqual({ at: START + MINUTE, by: "adam" });
  }
  db.exec("DELETE FROM whitelist");
  expect(await listed()).toBeNull();
});

test("an entry from before the ids counts by its name, and a player of the log leads to a page only when it is theirs", async () => {
  const { ask, as, did, says, list, db } = await filled();
  says([FOX, "Mossfox"]);
  did({ kind: "kicked", player: "mossfox", reason: "old" });
  expect((await ask("Mossfox"))[1]!.marks).toMatchObject([{ reason: "old" }]);
  did({ kind: "declined", player: "Nobody_1" });
  did({ kind: "declined", player: "Kim" }, KIM);
  did({ kind: "kicked", player: "Kim", reason: "" }, KIM);
  did({ kind: "listed", player: "TinkerTom" }, TOM);
  list([LENA, "TinkerTom"]);
  const there = async () => ((await (await as("adam")).call("GET", "/api/activity")) as unknown as [number, ActivityPage])[1].entries.flatMap((entry: Activity) => ("player" in entry ? [`${entry.kind} ${entry.player} ${entry.playerThere}`] : []));
  expect(await there()).toEqual(["listed TinkerTom false", "kicked Kim true", "declined Kim true", "declined Nobody_1 false", "kicked mossfox true"]);
  db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
  expect((await there()).filter((line) => line.endsWith("true"))).toEqual([]);
});

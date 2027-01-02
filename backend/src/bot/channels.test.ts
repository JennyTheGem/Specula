import { expect, onTestFinished, test, vi } from "vitest";
import type { BotGuild, OwnPlace, OwnReport, Wanted } from "../../../shared/bot.ts";
import { DEFAULT_SERVER_DISCORD, type ServerDiscord } from "../../../shared/serverDiscord.ts";
import { LOOK } from "../live.ts";
import { savePlan } from "../maintenance.ts";
import { filledApp } from "../testAccounts.ts";
import { BOT_SECRET } from "../testParts.ts";
import type { Bot } from "./bot.ts";
import { buildDoor } from "./door.ts";

const id = (n: number) => String(n).padStart(18, "1");
const [ONE, TWO, AWAY] = [100, 200, 300].map(id);
const [APP, OTHER_APP] = [9, 8].map(id);
const guild = (of: string, n: number): BotGuild => ({ id: of, name: `Guild ${n}`, mayBan: false, mayGiveRoles: false, channels: [{ id: id(40 + n), name: "general", category: null, open: true }], roles: [] });
const category = (of: string): OwnPlace => ({ guild: of, server: null, kind: "category" });
const log = (of: string, server = "survival"): OwnPlace => ({ guild: of, server, kind: "log" });
const status = (of: string, server = "survival"): OwnPlace => ({ guild: of, server, kind: "status" });
const DONE = [204, ""];
const INVALID = [400, "invalid"];

/** The bot is in ONE and TWO. tie saves settings past the routes, line is what the bot was told last, tell what it says about a channel. */
async function filled() {
  const all = await filledApp({ config: { botSecret: BOT_SECRET } });
  const { parts } = all;
  const { db, bot, sessions } = parts;
  // Else its pages' timer runs on into a later test, which counts what that one reads.
  onTestFinished(() => all.app.close());
  const door = buildDoor(parts)!;
  onTestFinished(() => door.close());
  const tie = (server: string, value: Partial<ServerDiscord>) =>
    sessions.change(() => {
      db.prepare("INSERT OR REPLACE INTO settings VALUES (?, 'discord', ?)").run(server, JSON.stringify({ ...DEFAULT_SERVER_DISCORD, ...value }));
      bot.changed();
    });
  const report = (application = APP, guilds = [guild(ONE, 1), guild(TWO, 2)]) => bot.report({ tokenSetAt: bot.seen()!.tokenSetAt, state: "online", name: "Specula", applicationId: application, guilds, away: [] });
  const set = (application = APP) => {
    sessions.change(() => bot.setToken("a.bot.token"));
    report(application);
  };
  set();
  const out = bot.open({ destroy() {}, writableEnded: false, req: { socket: { destroyed: false } } } as unknown as Parameters<Bot["open"]>[0]);
  if (typeof out === "string") throw new Error("No stream");
  let last = "";
  out.on("data", (text) => (last = String(text)));
  await new Promise((resolve) => setImmediate(resolve));
  const line = () => JSON.parse(last) as Wanted;
  const call = async (payload: object | string, headers: object = {}) => {
    const { statusCode, body } = await door.inject({ method: "PUT", url: "/channels", headers: { authorization: `Bearer ${BOT_SECRET}`, "content-type": "application/json", ...headers }, payload });
    return [statusCode, body && JSON.parse(body).error];
  };
  const tell = (of: string, place: OwnPlace | null, more: Partial<OwnReport> = {}) => call({ tokenSetAt: bot.seen()!.tokenSetAt, id: of, place, ...more });
  const rows = () => db.prepare("SELECT id, application, guild, server, kind FROM botChannels ORDER BY rowid").raw().all();
  return { ...all, db, bot, door, tie, report, set, line, call, tell, rows };
}

test("the bot is told at once what a server needs, and nothing more about it", async () => {
  const { tie, line } = await filled();
  const { token, tokenSetAt, ...nothing } = line();
  expect([token, typeof tokenSetAt, nothing]).toEqual(["a.bot.token", "number", { channels: [], remove: [], own: [], whitelist: [], states: [], messages: [] }]);
  tie("survival", { guild: ONE });
  expect(line()).toEqual({
    token,
    tokenSetAt,
    channels: [
      { ...category(ONE), name: null, id: null },
      { ...log(ONE), name: "survival", id: null },
      { ...status(ONE), name: "survival", id: null },
    ],
    remove: [],
    own: [],
    whitelist: [],
    states: [{ server: "survival", state: "offline", players: 0, maxPlayers: 20, maintenance: false }],
    messages: [],
  });
});

const NO_EVENTS = { started: false, stopped: false, crashed: false, backup: false };
test.each<[string, Partial<ServerDiscord>, string[]]>([
  ["everything", {}, ["category", "log", "status"]],
  ["one event", { events: { ...NO_EVENTS, crashed: true } }, ["category", "log", "status"]],
  ["no event", { events: NO_EVENTS }, ["category", "status"]],
  ["a picked channel", { channel: id(41) }, ["category", "status"]],
  ["no status", { status: false }, ["category", "log"]],
  ["neither", { status: false, events: NO_EVENTS }, []],
  ["no Discord server", { guild: null }, []],
  ["one the bot is not in", { guild: AWAY }, []],
])("with %s it makes only what is needed", async (_, value, kinds) => {
  const { tie, line } = await filled();
  tie("survival", { guild: ONE, ...value });
  expect(line().channels.map(({ kind }) => kind)).toEqual(kinds);
});

test("servers in one Discord server share a category, a removed one needs nothing, and another name is told at once", async () => {
  const { tie, line, db, bot, parts } = await filled();
  tie("old", { guild: ONE });
  tie("survival", { guild: ONE });
  tie("creative", { guild: ONE });
  expect(line().channels.map(({ kind, server }) => [kind, server])).toEqual([["category", null], ["log", "survival"], ["status", "survival"], ["log", "creative"], ["status", "creative"]]);
  parts.sessions.change(() => {
    db.exec("UPDATE servers SET name = 'Mossy' WHERE id = 'creative'");
    bot.changed();
  });
  expect(line().channels.at(-1)).toMatchObject({ name: "Mossy" });
});

test("the bot hears the state and how many play only of servers with a status channel, without a page and never who", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  onTestFinished(() => void vi.useRealTimers());
  const { tie, line, db } = await filled();
  tie("survival", { guild: ONE });
  tie("creative", { guild: ONE, status: false });
  const now = async (set: string) => {
    db.exec(`UPDATE servers SET ${set}`);
    const before = line();
    vi.advanceTimersByTime(LOOK);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const { states, ...rest } = line();
    expect(rest).toEqual({ ...before, states: undefined });
    return states;
  };
  const is = (state: string, players: number | null, maxPlayers = 20) => [{ server: "survival", state, players, maxPlayers, maintenance: false }];
  expect(line().states).toEqual(is("offline", 0));
  expect(await now("state = 'starting'")).toEqual(is("starting", null));
  expect(await now("state = 'online'")).toEqual(is("online", null));
  const ran = JSON.stringify({ game: { maxPlayers: 7 }, version: "1.21.11" });
  const online = JSON.stringify([{ uuid: "a-made-up-uuid", name: "Mossfox", joinedAt: 1 }, { uuid: "another-uuid", name: "Fernowl", joinedAt: 2 }]);
  expect(await now(`online = '${online}', ranWith = '${ran}'`)).toEqual(is("online", 2, 7));
  expect(JSON.stringify(line())).not.toMatch(/Mossfox|uuid/);
  expect(await now("state = 'crashed'")).toEqual(is("crashed", 0, 7));
  tie("survival", { guild: ONE, status: false });
  expect(line().states).toEqual([]);
});

test("the bot hears that a server is under maintenance, and never the text, since when or who may join", async () => {
  const { tie, line, db, bot, parts } = await filled();
  const save = (plan: object, server = "survival") => parts.sessions.change(() => {
    savePlan(db, server, { since: 4242, message: "A secret text", players: [{ uuid: "a-made-up-uuid", name: "Mossfox" }], holds: true, ...plan });
    bot.changed();
  });
  tie("survival", { guild: ONE });
  tie("creative", { guild: ONE });
  const on = () => line().states.map(({ maintenance }) => maintenance);
  expect(on()).toEqual([false, false]);
  save({});
  expect([on(), line().states[0]]).toEqual([[true, false], { server: "survival", state: "offline", players: 0, maxPlayers: 20, maintenance: true }]);
  expect(JSON.stringify(line())).not.toMatch(/secret|4242|Mossfox|uuid/);
  // Off, and its whitelist is not back in the file yet.
  save({ since: null });
  expect(on()).toEqual([false, false]);
});

test("what the bot made is stored and told back, and the same again changes nothing", async () => {
  const { tie, line, tell, rows } = await filled();
  tie("survival", { guild: ONE });
  for (const [n, place] of [category(ONE), log(ONE), status(ONE)].entries()) expect([await tell(id(11 + n), place), await tell(id(11 + n), place)]).toEqual([DONE, DONE]);
  expect(rows()).toEqual([[id(11), APP, ONE, null, "category"], [id(12), APP, ONE, "survival", "log"], [id(13), APP, ONE, "survival", "status"]]);
  expect(line()).toMatchObject({ channels: [11, 12, 13].map((n) => ({ id: id(n) })), remove: [], own: [11, 12, 13].map(id) });
  // Somebody deleted it in Discord, so the bot made another one.
  expect(await tell(id(14), status(ONE))).toEqual(DONE);
  expect(line().own).toEqual([11, 12, 14].map(id));
});

test.each<[string, Partial<ServerDiscord> | null]>([
  ["moved to another Discord server", { guild: TWO }],
  ["untied", { guild: null }],
  ["without its status", { guild: ONE, status: false }],
  ["removed", null],
])("of a server that is %s only the status channel has to go, and comes back with the same id while it is there", async (_, value) => {
  const { tie, line, tell, db, bot, parts, rows } = await filled();
  tie("survival", { guild: ONE });
  tie("creative", { guild: ONE });
  const places = [category(ONE), log(ONE), status(ONE), log(ONE, "creative"), status(ONE, "creative")];
  for (const [n, place] of places.entries()) await tell(id(11 + n), place);
  // It is needed, so it was not deleted for us.
  expect(await tell(id(13), null)).toEqual(INVALID);
  const before = rows();
  if (value) tie("survival", value);
  else
    parts.sessions.change(() => {
      db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
      bot.changed();
    });
  expect(line()).toMatchObject({ remove: [{ guild: ONE, id: id(13) }], own: [11, 12, 13, 14, 15].map(id) });
  // The others never go.
  for (const n of [11, 12, 14, 15]) expect(await tell(id(n), null)).toEqual(INVALID);
  expect(rows()).toEqual(before);
  if (value) {
    tie("survival", { guild: ONE });
    expect(line()).toMatchObject({ channels: [11, 12, 13, 14, 15].map((n) => ({ id: id(n) })), remove: [] });
    tie("survival", value);
  }
  expect([await tell(id(13), null), await tell(id(13), null)]).toEqual([DONE, DONE]);
  expect(line()).toMatchObject({ remove: [], own: [11, 12, 14, 15].map(id) });
});

test.each<[string, Partial<ServerDiscord> | null]>([
  ["moved to another Discord server", { guild: TWO }],
  ["untied", { guild: null }],
  ["left without its channels", { guild: ONE, status: false, events: NO_EVENTS }],
  ["removed", null],
])("what the bot was asked for and made while the server was %s is stored, and only the status channel has to go", async (_, value) => {
  const { tie, line, tell, db, bot, parts } = await filled();
  tie("survival", { guild: ONE });
  if (value) tie("survival", value);
  else
    parts.sessions.change(() => {
      db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
      bot.changed();
    });
  for (const [n, place] of [category(ONE), log(ONE), status(ONE)].entries()) expect([await tell(id(11 + n), place), await tell(id(11 + n), place)]).toEqual([DONE, DONE]);
  expect(line()).toMatchObject({ remove: [{ guild: ONE, id: id(13) }], own: [11, 12, 13].map(id) });
  // Nobody asked for another one.
  expect(await tell(id(22), log(ONE))).toEqual(INVALID);
  // All else is checked as ever.
  expect([await tell(id(11), status(ONE)), await tell(id(41), status(ONE)), await tell(id(21), log(ONE, "creative"))]).toEqual([INVALID, INVALID, INVALID]);
});

test("one that is made again because somebody deleted it, and that nobody wants any more by then, is stored too", async () => {
  const { tie, line, tell } = await filled();
  tie("survival", { guild: ONE });
  for (const [n, place] of [category(ONE), log(ONE), status(ONE)].entries()) await tell(id(11 + n), place);
  tie("survival", { guild: null });
  // The old one is gone in Discord.
  expect(await tell(id(13), null)).toEqual(DONE);
  for (const [n, place] of [category(ONE), log(ONE), status(ONE)].entries()) expect(await tell(id(21 + n), place)).toEqual(DONE);
  expect(line()).toMatchObject({ remove: [{ guild: ONE, id: id(23) }], own: [21, 22, 23].map(id) });
  expect(await tell(id(33), status(ONE))).toEqual(INVALID);
});

test("where the bot is not any more nothing has to go, until it is back", async () => {
  const { tie, line, tell, report } = await filled();
  tie("survival", { guild: ONE });
  await tell(id(13), status(ONE));
  tie("survival", { guild: null });
  report(APP, [guild(TWO, 2)]);
  expect(line()).toMatchObject({ remove: [], own: [id(13)] });
  report();
  expect(line().remove).toEqual([{ guild: ONE, id: id(13) }]);
});

test("another application has nothing of the old one and cannot touch it, and the old one finds all again", async () => {
  const { tie, line, tell, set, rows, parts, bot } = await filled();
  tie("survival", { guild: ONE });
  for (const [n, place] of [category(ONE), log(ONE), status(ONE)].entries()) await tell(id(11 + n), place);
  const before = rows();
  parts.sessions.change(() => bot.removeToken());
  expect([line(), rows()]).toEqual([{ token: null, tokenSetAt: null, channels: [], remove: [], own: [], whitelist: [], states: [], messages: [] }, before]);
  parts.sessions.change(() => bot.setToken("another.bot.token"));
  // Nobody knows yet which application it is.
  expect([line().channels, await tell(id(21), log(ONE))]).toEqual([[], INVALID]);
  set(OTHER_APP);
  expect(line()).toMatchObject({ channels: [{ id: null }, { id: null }, { id: null }], remove: [], own: [] });
  expect([await tell(id(12), log(ONE)), await tell(id(21), log(ONE))]).toEqual([INVALID, DONE]);
  tie("survival", { guild: null });
  expect([line().remove, await tell(id(13), null)]).toEqual([[], INVALID]);
  expect(rows()).toEqual([...before, [id(21), OTHER_APP, ONE, "survival", "log"]]);
  tie("survival", { guild: ONE });
  set();
  expect(line().channels.map(({ id }) => id)).toEqual([11, 12, 13].map(id));
});

test.each<[string, (all: { tokenSetAt: number }) => object | string, unknown[]]>([
  ["a server that is not tied", () => ({ place: log(ONE, "creative") }), INVALID],
  ["a server that is not there", () => ({ place: log(ONE, "nowhere") }), INVALID],
  ["a removed server", () => ({ place: log(ONE, "old") }), INVALID],
  ["another Discord server", () => ({ place: log(TWO) }), INVALID],
  ["a category where nothing is tied", () => ({ place: category(TWO) }), INVALID],
  ["an id that is stored for something else", () => ({ id: id(11), place: status(ONE) }), INVALID],
  ["the channel an admin picked for another server", () => ({ id: id(42) }), INVALID],
  ["a text channel of somebody else as status", () => ({ id: id(41), place: status(ONE) }), INVALID],
  ["a text channel of somebody else as category", () => ({ id: id(41), place: category(ONE) }), INVALID],
  ["an older token", ({ tokenSetAt }) => ({ tokenSetAt: tokenSetAt - 1 }), [409, "oldToken"]],
  ["a category of a server", () => ({ place: { ...category(ONE), server: "survival" } }), INVALID],
  ["an unknown kind", () => ({ place: { ...log(ONE), kind: "text" } }), INVALID],
  ["no place", () => ({ place: undefined }), INVALID],
  ["an id that is none", () => ({ id: "general" }), INVALID],
  ["an id as a number", () => ({ id: 1234567890 }), INVALID],
  ["an unknown field", () => ({ name: "x" }), INVALID],
  ["an unknown field of the place", () => ({ place: { ...log(ONE), name: "x" } }), INVALID],
  ["broken JSON", () => "{", INVALID],
  ["null", () => "null", INVALID],
  ["a large body", () => ({ place: log(ONE, "x".repeat(1024)) }), [413, "invalid"]],
])("%s is refused and nothing is stored", async (_, change, answer) => {
  const { tie, tell, call, rows, bot } = await filled();
  tie("survival", { guild: ONE });
  tie("creative", { guild: TWO, channel: id(42), status: false });
  await tell(id(11), category(ONE));
  const before = rows();
  const { tokenSetAt } = bot.seen()!;
  const body = change({ tokenSetAt });
  expect(await call(typeof body === "string" ? body : { tokenSetAt, id: id(21), place: log(ONE), ...body })).toEqual(answer);
  expect(rows()).toEqual(before);
});

test("without the secret or from a browser nobody tells anything", async () => {
  const { tie, tell, call, rows, bot } = await filled();
  tie("survival", { guild: ONE });
  const body = { tokenSetAt: bot.seen()!.tokenSetAt, id: id(21), place: log(ONE) };
  expect([await call(body, { authorization: "" }), await call(body, { origin: "null" }), rows()]).toEqual([[401, "signedOut"], [403, "forbidden"], []]);
  expect(await tell(id(21), log(ONE))).toEqual(DONE);
});

test("nobody can pick one of the bot's own channels, also when the bot tells of it", async () => {
  const { tie, tell, report, open } = await filled();
  tie("survival", { guild: ONE });
  const one = guild(ONE, 1);
  report(APP, [{ ...one, channels: [...one.channels, { ...one.channels[0], id: id(12), name: "survival-log" }] }]);
  const page = open();
  await page.signIn("adam");
  const offered = async () => ((await page.call("GET", "/api/discord"))[1] as { guilds: BotGuild[] }).guilds[0].channels.map(({ id }) => id);
  const pick = async (channel: string) => (await page.call("PATCH", "/api/servers/survival/settings", { discord: { channel } }))[0];
  expect(await offered()).toEqual([id(41), id(12)]);
  expect(await tell(id(12), log(ONE))).toEqual(DONE);
  expect([await offered(), await pick(id(12)), await pick(id(41))]).toEqual([[id(41)], 400, 200]);
  // Also once it is not needed any more.
  expect([await offered(), await pick(id(12))]).toEqual([[id(41)], 400]);
});

test("a switch on the page reaches the bot at once", async () => {
  const { tie, line, open } = await filled();
  tie("survival", { guild: ONE });
  const page = open();
  await page.signIn("adam");
  await page.call("PATCH", "/api/servers/survival/settings", { discord: { status: false } });
  expect(line().channels.map(({ kind }) => kind)).toEqual(["category", "log"]);
});

test("a server removed over its route has its status channel deleted by the bot", async () => {
  const { tie, line, tell, open } = await filled();
  tie("survival", { guild: ONE });
  for (const [n, place] of [category(ONE), log(ONE), status(ONE)].entries()) expect(await tell(id(11 + n), place)).toEqual(DONE);
  const page = open();
  await page.signIn("adam");
  expect(await page.call("DELETE", "/api/servers/survival")).toEqual(DONE);
  await vi.waitFor(() => expect(line()).toMatchObject({ channels: [], remove: [{ guild: ONE, id: id(13) }], own: [11, 12, 13].map(id) }));
});

test("the long list of Discord servers is read once, however often the bot says something", async () => {
  const { tie, call, db, bot } = await filled();
  tie("survival", { guild: ONE });
  const text = db.prepare("SELECT guilds FROM bot").pluck().get();
  const body = { tokenSetAt: bot.seen()!.tokenSetAt, id: id(20), place: log(TWO) };
  await call(body);
  const parse = vi.spyOn(JSON, "parse");
  onTestFinished(() => parse.mockRestore());
  for (let n = 0; n < 20; n++) expect(await call(body)).toEqual(INVALID);
  // At most once, for the pages.
  expect(parse.mock.calls.filter(([said]) => said === text).length).toBeLessThan(2);
});

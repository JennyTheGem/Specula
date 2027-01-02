import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import type { BotGuild } from "../../shared/bot.ts";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { buildApp } from "./app.ts";
import { CONFIRMED } from "./auth/sessions.ts";
import type { Bot } from "./bot/bot.ts";
import { GATHER } from "./discord.ts";
import { LOGGER } from "./http/shield.ts";
import { LOOK } from "./live.ts";
import { browser, filledApp } from "./testAccounts.ts";

const id = (n: number) => String(n).padStart(18, "1");
const guild = (n: number): BotGuild => ({ id: id(n), name: `Guild ${n}`, mayBan: true, mayGiveRoles: true, channels: [{ id: id(n + 1), name: `general ${n}`, category: null, open: true }], roles: [{ id: id(n + 2), name: `Player ${n}`, canGive: true, power: false }] });
/** The bot opens its stream. */
function streamOf(bot: Bot) {
  const socket = { destroyed: false };
  const out = bot.open({ destroy() {}, writableEnded: false, req: { socket } } as unknown as Parameters<Bot["open"]>[0]);
  if (typeof out === "string") throw new Error("No stream");
  return { out, socket };
}
afterEach(() => void vi.useRealTimers());
const AT = "/api/discord";
const TOKEN_AT = "/api/discord/token";
const DONE = [204, ""];
const INVALID = [400, { error: "invalid" }];
const CONFIRM = [403, { error: "confirm" }];
const FORBIDDEN = [403, { error: "forbidden" }];

/** nora is admin of survival and helper of creative, cora another owner, lotte admin of survival with a given password. The bot is in 10, 20 and 30: survival is tied to 10, creative to 20, a removed server to 30. */
async function filled(given: Parameters<typeof filledApp>[0] = {}) {
  const all = await filledApp(given);
  const { parts, fill, open } = all;
  await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  await fill.account("cora", { coOwner: true });
  await fill.account("lotte", { roles: { survival: "admin" }, ownPassword: false });
  const { db, bot, sessions } = parts;
  const tie = (server: string, value: object | string) => db.prepare("INSERT OR REPLACE INTO settings VALUES (?, 'discord', ?)").run(server, typeof value === "string" ? value : JSON.stringify(value));
  tie("survival", { ...DEFAULT_SERVER_DISCORD, guild: id(10) });
  tie("creative", { ...DEFAULT_SERVER_DISCORD, guild: id(20) });
  tie("old", { ...DEFAULT_SERVER_DISCORD, guild: id(30) });
  const set = (token = "a.bot.token") => sessions.change(() => bot.setToken(token));
  const report = (guilds = [10, 20, 30].map(guild), name = "Specula", isPublic?: boolean) => bot.report({ tokenSetAt: bot.seen()!.tokenSetAt, state: "online", name, applicationId: id(9), isPublic, guilds, away: [] });
  const as = async (name: string) => {
    const page = open();
    if (name) await page.signIn(name);
    return page;
  };
  const read = async (name: string) => (await as(name)).call("GET", AT) as Promise<[number, { guilds: { id: string; servers: string[] }[] }]>;
  return { ...all, tie, set, report, as, read };
}

test("who manages everything gets the bot with all its Discord servers and what is tied to each", async () => {
  const { set, report, read, parts } = await filled();
  set();
  report();
  const [ten, twenty, thirty] = [10, 20, 30].map(guild);
  const all = { tokenSetAt: parts.bot.seen()!.tokenSetAt, state: "offline", name: "Specula", applicationId: id(9), isPublic: null, hasAddress: false, guilds: [{ ...ten, servers: ["survival"] }, { ...twenty, servers: ["creative"] }, { ...thirty, servers: [] }] };
  for (const name of ["adam", "cora", "olivia"]) expect([name, await read(name)]).toEqual([name, [200, all]]);
});

test("the admin of one server gets only its Discord server, and nothing there tells of others", async () => {
  const { set, report, read, tie } = await filled();
  set();
  report();
  const [status, mine] = await read("nora");
  expect([status, mine]).toMatchObject([200, { state: "offline", name: "Specula", guilds: [{ ...guild(10), servers: ["survival"] }] }]);
  expect(JSON.stringify(mine)).not.toMatch(new RegExp(`creative|old|(Guild|general|Player) [23]0|${id(20)}|${id(30)}`));
  // One that both share.
  tie("creative", { ...DEFAULT_SERVER_DISCORD, guild: id(10) });
  expect((await read("nora"))[1].guilds).toEqual([{ ...guild(10), servers: ["survival"] }]);
  expect((await read("adam"))[1].guilds.map(({ servers }) => servers)).toEqual([["survival", "creative"], [], []]);
  tie("survival", DEFAULT_SERVER_DISCORD);
  expect((await read("nora"))[1].guilds).toEqual([]);
});

test("only who manages everything gets to know whether strangers can add the bot", async () => {
  const { set, report, read } = await filled();
  set();
  for (const isPublic of [true, false]) {
    report(undefined, undefined, isPublic);
    for (const [name, seen] of [["olivia", isPublic], ["cora", isPublic], ["adam", isPublic], ["nora", null]] as const) expect([name, await read(name)]).toMatchObject([name, [200, { isPublic: seen }]]);
  }
});

test("nobody else gets anything", async () => {
  const { set, report, read } = await filled();
  set();
  report();
  expect([await read("mira"), await read("jonas"), await read("lotte"), await read("")]).toEqual([FORBIDDEN, FORBIDDEN, [403, { error: "mustChangePassword" }], [401, { error: "signedOut" }]]);
});

test("without a token it is null", async () => {
  const { as } = await filled();
  for (const name of ["nora", "adam"]) {
    const { statusCode, body } = await (await as(name)).send("GET", AT);
    expect([name, statusCode, body]).toEqual([name, 200, "null"]);
  }
});

test("a broken or older row of settings counts as the settings page shows it", async () => {
  const { set, report, read, tie } = await filled();
  set();
  report();
  tie("survival", "{broken");
  tie("creative", { guild: id(20), whitelist: "maybe" });
  const servers = async () => (await read("adam"))[1].guilds.map(({ servers }) => servers);
  expect(await servers()).toEqual([[], ["creative"], []]);
  tie("creative", { ...DEFAULT_SERVER_DISCORD, guild: 20 });
  expect(await servers()).toEqual([[], [], []]);
  // The bot is not in it.
  tie("creative", { ...DEFAULT_SERVER_DISCORD, guild: id(40) });
  expect(await servers()).toEqual([[], [], []]);
});

/** The page of the main owner, what is stored, and a clock to move. */
async function asOwner() {
  const time = { now: Date.UTC(2026, 11, 27) };
  const all = await filled({ clock: () => time.now });
  const { parts, as } = all;
  const { db, bot, sessions, secrets } = parts;
  const page = await as("olivia");
  const put = (token: unknown, on = page) => on.call("PUT", TOKEN_AT, typeof token === "string" ? { token } : (token as object));
  const remove = (on = page) => on.call("DELETE", TOKEN_AT);
  const stored = () => {
    const sealed = db.prepare<[], Buffer>("SELECT sealed FROM secrets WHERE purpose = 'botToken'").pluck().get();
    return sealed ? secrets.open(sealed, "botToken") : null;
  };
  const kinds = () => db.prepare<[], string>("SELECT name || ' ' || kind FROM activity WHERE kind LIKE 'discord%' ORDER BY id").pluck().all();
  const { change } = sessions;
  /** Runs right between the gate and the change. */
  const between = (work: () => void) => vi.spyOn(sessions, "change").mockImplementationOnce((then) => (work(), change(then)));
  return { ...all, db, bot, time, page, put, remove, stored, kinds, between };
}

test("the first token asks nothing, replacing and removing ask for the password after ten minutes", async () => {
  const { page, put, remove, stored, kinds, time, report, read } = await asOwner();
  time.now += CONFIRMED;
  expect(await put("the.first.one")).toEqual(DONE);
  expect([stored(), kinds()]).toEqual(["the.first.one", ["olivia discordTokenSet"]]);
  report();
  expect([await put("the.second.one"), await remove()]).toEqual([CONFIRM, CONFIRM]);
  expect([stored(), kinds()]).toEqual(["the.first.one", ["olivia discordTokenSet"]]);

  const typed = () => page.call("POST", "/api/session/confirm", { account: page.me(), password: "correct-horse-battery" });
  await typed();
  time.now++;
  expect(await put("the.second.one")).toEqual(DONE);
  // Another token is another bot.
  expect((await read("olivia"))[1]).toEqual({ tokenSetAt: time.now, state: "offline", name: null, applicationId: null, isPublic: null, hasAddress: false, guilds: [] });
  time.now += CONFIRMED;
  expect(await remove()).toEqual(CONFIRM);
  await typed();
  expect(await remove()).toEqual(DONE);
  expect([stored(), kinds()]).toEqual([null, ["olivia discordTokenSet", "olivia discordTokenReplaced", "olivia discordTokenRemoved"]]);
  // Then the next one is a first one again.
  time.now += CONFIRMED;
  expect(await put("the.third.one")).toEqual(DONE);
  expect([stored(), kinds().at(-1)]).toEqual(["the.third.one", "olivia discordTokenSet"]);
});

test("a removed token leaves nothing sealed behind, and what the servers have set stays", async () => {
  const { page, put, remove, report, db } = await asOwner();
  await put("the.first.one");
  report();
  const settings = () => db.prepare("SELECT * FROM settings").all();
  const before = settings();
  expect(await remove()).toEqual(DONE);
  expect([db.prepare("SELECT purpose FROM secrets").pluck().all(), db.prepare("SELECT * FROM bot").all(), settings()]).toEqual([["check"], [], before]);
  expect(await page.call("GET", AT)).toEqual([200, null]);
  expect(await remove()).toEqual([404, { error: "unknown" }]);
});

test("everyone but the main owner is refused, and nothing changes", async () => {
  const { as, put, remove, stored, kinds } = await asOwner();
  await put("the.first.one");
  for (const [name, refused] of [["cora", FORBIDDEN], ["adam", FORBIDDEN], ["nora", FORBIDDEN], ["mira", FORBIDDEN], ["jonas", FORBIDDEN], ["lotte", [403, { error: "mustChangePassword" }]], ["", [401, { error: "signedOut" }]]] as const) {
    const page = await as(name);
    expect([name, await put("another.bot.token", page), await put("wrong", page), await remove(page)]).toEqual([name, refused, refused, refused]);
  }
  expect([stored(), kinds()]).toEqual(["the.first.one", ["olivia discordTokenSet"]]);
});

test("right, password and token count as they are in the change", async () => {
  const { put, remove, stored, kinds, between, db, bot, ids, time, parts } = await asOwner();
  const owner = (id: string) => () => void db.prepare("UPDATE owner SET account = ?").run(id);
  between(owner(ids.adam));
  expect(await put("the.first.one")).toEqual(FORBIDDEN);
  owner(ids.olivia)();
  time.now += CONFIRMED;
  // Someone else was faster, so this one replaces it.
  between(() => parts.sessions.change(() => bot.setToken("a.faster.one")));
  vi.mocked(parts.sessions.change).mockClear();
  expect(await put("the.first.one")).toEqual(CONFIRM);
  expect([stored(), kinds()]).toEqual(["a.faster.one", []]);
  between(owner(ids.adam));
  expect(await remove()).toEqual(FORBIDDEN);
  owner(ids.olivia)();
  between(() => void db.exec("DELETE FROM secrets WHERE purpose = 'botToken'"));
  expect(await remove()).toEqual([404, { error: "unknown" }]);
  expect(kinds()).toEqual([]);
});

test("two at once: each token gets a number of its own, and the last one stays", async () => {
  const { put, remove, stored, kinds, bot, report } = await asOwner();
  expect(await Promise.all([put("the.first.one"), put("the.second.one")])).toEqual([DONE, DONE]);
  const second = bot.seen()!.tokenSetAt;
  expect([stored(), kinds()]).toEqual(["the.second.one", ["olivia discordTokenSet", "olivia discordTokenReplaced"]]);
  expect(() => bot.report({ tokenSetAt: second - 1, state: "refused" })).toThrow("oldToken");
  report();
  expect(await Promise.all([remove(), put("the.third.one")])).toEqual([DONE, DONE]);
  expect([stored(), kinds().slice(2)]).toEqual(["the.third.one", ["olivia discordTokenRemoved", "olivia discordTokenSet"]]);
  expect(await Promise.all([remove(), remove()])).toEqual([DONE, [404, { error: "unknown" }]]);
  await put("the.fourth.one");
  expect(bot.seen()).toEqual({ tokenSetAt: second + 2, state: "offline", name: null, applicationId: null, isPublic: null, guilds: [] });
});

test("what is no token is refused before anything is stored, and none is in an answer or the log", async () => {
  const { as, parts, db, stored, kinds } = await asOwner();
  const log: string[] = [];
  const page = browser(buildApp(parts, { logger: { ...LOGGER, level: "trace", stream: { write: (line: string) => void log.push(line) } } }), (await as("olivia")).cookies);
  const token = "a-mark.of-the.bot-token";
  const long = `a-mark.of-the.${"x".repeat(187)}`;
  const answers: unknown[] = [];
  for (const body of [{}, { token: null }, { token: 5 }, { token: [token] }, { token: "" }, { token: "a-mark" }, { token: `${token} ` }, { token: `${token}\n` }, { token: long }, { token, more: 1 }, { token: "a-mark".repeat(200) }, `{"token":"${token}"`, `"${token}"`, [token]]) answers.push(await page.call("PUT", TOKEN_AT, body));
  expect(answers).toEqual(answers.map(() => INVALID));
  const huge = await page.call("PUT", TOKEN_AT, { token: "a-mark".repeat(400) });
  expect([huge, stored(), kinds()]).toEqual([[413, { error: "invalid" }], null, []]);

  // The longest there can be, with every letter escaped.
  const escaped = [...long.slice(0, 200)].map((letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");
  expect(await page.call("PUT", TOKEN_AT, `{"token":"${escaped}"}`)).toEqual(DONE);
  expect(stored()).toBe(long.slice(0, 200));
  // Something inside fails.
  db.exec("ALTER TABLE bot RENAME COLUMN name TO gone");
  expect(await page.call("PUT", TOKEN_AT, { token })).toEqual([500, { error: "Something went wrong" }]);
  expect(log.join("")).toContain("SqliteError");
  expect(JSON.stringify(answers) + log.join("") + JSON.stringify(db.prepare("SELECT * FROM activity").all())).not.toMatch(/a-mark|of-the/);
});

test("the bot hears at once of another token and that it is gone", async () => {
  const { put, remove, bot } = await asOwner();
  const { out } = streamOf(bot);
  const next = () => JSON.parse(String(out.read())).token as string | null;
  const heard = [next()];
  for (const change of [() => put("the.first.one"), () => put("the.second.one"), () => remove()]) {
    await change();
    heard.push(next());
  }
  bot.close();
  expect(heard).toEqual([null, "the.first.one", "the.second.one", null]);
});

/** Open pages of some, and their events about the bot. news says who heard how many since the last time, after a wait. */
async function listening(...names: string[]) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const all = await asOwner();
  const pages = await Promise.all(names.map(async (name) => ({ name, ...(await (await all.as(name)).listen()) })));
  const seen = new Map<string, number>();
  const news = async (wait = GATHER) => {
    vi.advanceTimersByTime(wait);
    await new Promise((resolve) => setImmediate(resolve));
    return Object.fromEntries(
      pages.flatMap(({ name, heard }) => {
        const count = heard().filter(({ type }) => type === "discord").length;
        const fresh = count - (seen.get(name) ?? 0);
        seen.set(name, count);
        return fresh ? [[name, fresh]] : [];
      }),
    );
  };
  const save = async (server: string, discord: object) => (await all.page.call("PATCH", `/api/servers/${server}/settings`, { discord }))[0];
  onTestFinished(() => all.parts.live.close());
  return { ...all, pages, news, save };
}
const ONCE = { olivia: 1 };

test("whoever manages something hears of the bot, nobody else, and the event is empty", async () => {
  const { put, news, pages, bot } = await listening("olivia", "cora", "adam", "nora", "mira", "jonas");
  expect(await news(5 * LOOK)).toEqual({});
  const all = { olivia: 1, cora: 1, adam: 1, nora: 1 };
  await put("the.first.one");
  expect(await news(0)).toEqual(all);
  streamOf(bot).out.resume();
  expect(await news(GATHER - 1)).toEqual({});
  expect(await news(1)).toEqual(all);
  expect(pages[0].text()).toContain('data: {"type":"discord"}\n\n');
  expect(await news(5 * LOOK)).toEqual({});
});

test("everything the page shows is heard of once, and the same again is not", async () => {
  const { put, remove, news, bot, report, save } = await listening("olivia");
  await put("the.first.one");
  expect(await news()).toEqual(ONCE);
  const { out, socket } = streamOf(bot);
  // Else it counts as one that does not read, and is cut.
  out.resume();
  expect(await news()).toEqual(ONCE);
  const [ten, twenty] = [guild(10), guild(20)];
  const reports: Parameters<typeof report>[] = [
    [[ten, twenty]],
    [[ten, twenty], "Another"],
    [[{ ...ten, name: "New name" }, twenty]],
    [[{ ...ten, channels: [] }, twenty]],
    [[{ ...ten, channels: [], roles: [{ ...ten.roles[0], power: true }] }, twenty]],
    [[twenty]],
    [[twenty], undefined, true],
    [[twenty], undefined, false],
  ];
  for (const one of reports) {
    report(...one);
    expect([one, await news()]).toEqual([one, ONCE]);
    report(...one);
    expect([one, await news(2 * LOOK)]).toEqual([one, {}]);
  }
  expect(await save("survival", { guild: id(20) })).toBe(200);
  expect(await news()).toEqual(ONCE);
  // Another field, the same one again, and one that no page about the bot shows.
  for (const changes of [{ whitelist: false }, { guild: id(20) }]) expect([await save("survival", changes), await news(2 * LOOK)]).toEqual([200, {}]);
  expect(await save("creative", { guild: null })).toBe(200);
  expect(await news()).toEqual(ONCE);
  bot.report({ tokenSetAt: bot.seen()!.tokenSetAt, state: "refused" });
  expect(await news()).toEqual(ONCE);
  await put("the.second.one");
  expect(await news()).toEqual(ONCE);
  // It ends without a word.
  socket.destroyed = true;
  expect(await news(LOOK + GATHER)).toEqual(ONCE);
  expect(bot.seen()).toMatchObject({ state: "offline" });
  out.destroy();
  await remove();
  expect(await news()).toEqual(ONCE);
  expect(await news(2 * LOOK)).toEqual({});
});

test("a bot that comes and goes is told once a second at most, and the last state always arrives", async () => {
  const { put, news, bot, page } = await listening("olivia");
  await put("the.first.one");
  await news();
  let heard = 0;
  // Twenty times in two seconds.
  for (let i = 0; i < 20; i++) {
    streamOf(bot).out.destroy();
    heard += (await news(100)).olivia ?? 0;
  }
  expect(heard).toBe(2);
  streamOf(bot);
  // This page asks before all is as it was.
  expect(await page.call("GET", AT)).toMatchObject([200, { state: "starting" }]);
  bot.close();
  expect(await news()).toEqual(ONCE);
  expect(await page.call("GET", AT)).toMatchObject([200, { state: "offline" }]);
});

test("however often the bot comes or says the same, the whole list is read once and once more before it is told", async () => {
  const { put, news, bot } = await listening("olivia");
  await put("the.first.one");
  const seen = vi.spyOn(bot, "seen");
  const reads = () => seen.mock.calls.length;
  for (let i = 0; i < 50; i++) streamOf(bot).out.destroy();
  await news(0);
  expect(reads()).toBe(1);
  await news();
  expect(reads()).toBe(2);
  streamOf(bot);
  const { tokenSetAt } = bot.seen()!;
  bot.report({ tokenSetAt, state: "refused" });
  await news();
  seen.mockClear();
  for (let i = 0; i < 50; i++) bot.report({ tokenSetAt, state: "refused" });
  expect([reads(), await news()]).toEqual([0, {}]);
});

test("what the main owner or an admin did is heard of at once, also while the bot comes and goes", async () => {
  const { put, remove, news, bot, save, report } = await listening("olivia");
  await put("the.first.one");
  expect(await news(0)).toEqual(ONCE);
  streamOf(bot).out.resume();
  report();
  // What waited of the bot goes out with it.
  expect([await save("survival", { guild: id(20) }), await news(0)]).toEqual([200, ONCE]);
  expect(await news(2 * GATHER)).toEqual({});
  bot.report({ tokenSetAt: bot.seen()!.tokenSetAt, state: "refused" });
  expect([await save("survival", { whitelist: false }), await remove()]).toEqual([200, DONE]);
  expect(await news(0)).toEqual({ olivia: 2 });
  expect(await news(2 * GATHER)).toEqual({});
});

test("the Discord server of a removed Minecraft server is free again at once", async () => {
  const { put, page, news, report, read, db } = await listening("olivia", "nora");
  await put("the.first.one");
  report();
  await news();
  expect(await page.call("DELETE", "/api/servers/survival")).toEqual(DONE);
  // nora was admin of only that one.
  expect(await news(0)).toEqual(ONCE);
  expect((await read("olivia"))[1].guilds.map(({ servers }) => servers)).toEqual([[], ["creative"], []]);
  expect(db.prepare("SELECT server FROM settings ORDER BY server").pluck().all()).toEqual(["creative", "old"]);
  // One without a Discord server changes nothing there.
  db.exec("DELETE FROM settings WHERE server = 'creative'");
  await news(2 * LOOK);
  expect(await page.call("DELETE", "/api/servers/creative")).toEqual(DONE);
  expect(await news(2 * LOOK)).toEqual({});
});

test("a change that is undone tells nobody, one that is written only afterwards", async () => {
  const { news, bot, parts } = await listening("olivia");
  const change = (last: () => void) =>
    parts.sessions.change(() => {
      bot.setToken("the.first.one");
      last();
    });
  expect(() => change(() => {
    throw new Error("undone");
  })).toThrow("undone");
  expect(await news(2 * LOOK)).toEqual({});
  const timers = vi.getTimerCount();
  const sent = vi.spyOn(parts.live, "send");
  change(() => expect(sent).not.toHaveBeenCalled());
  expect([sent.mock.calls, vi.getTimerCount(), await news(0)]).toEqual([[[{ type: "discord" }]], timers, ONCE]);
});

test("what another process deletes is heard of after the next look, also without the bot", async () => {
  const { put, news, db } = await listening("olivia");
  await put("the.first.one");
  await news();
  // As forget-secrets does.
  db.exec("DELETE FROM secrets WHERE purpose = 'botToken'");
  expect(await news(LOOK + GATHER)).toEqual(ONCE);
  db.exec("UPDATE servers SET removedAt = 1");
  expect(await news(2 * LOOK)).toEqual({});
});

test("while the database fails nobody hears wrong news and nothing ends, then it is made up for", async () => {
  const { put, news, db, bot } = await listening("olivia");
  const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
  onTestFinished(() => warned.mockRestore());
  await put("the.first.one");
  await news();
  const { out } = streamOf(bot);
  // It fails when the news go out.
  db.exec("ALTER TABLE sessions RENAME TO gone");
  expect(await news()).toEqual({});
  db.exec("ALTER TABLE gone RENAME TO sessions");
  expect(warned).toHaveBeenCalledTimes(1);
  expect(await news(LOOK + GATHER)).toEqual(ONCE);
  // And when it looks.
  db.exec("ALTER TABLE settings RENAME TO gone");
  out.destroy();
  await new Promise((resolve) => setImmediate(resolve));
  expect([warned.mock.calls.length, await news()]).toEqual([2, {}]);
  db.exec("ALTER TABLE gone RENAME TO settings");
  expect(await news(LOOK + GATHER)).toEqual(ONCE);
});

test.each(["during", "after"])("the end of the app %s a wait ends all of it", async (when) => {
  const { put, app, bot, parts, news } = await listening("olivia");
  await put("the.first.one");
  await news();
  const timers = vi.getTimerCount();
  const { out } = streamOf(bot);
  // Its own and the wait.
  expect(vi.getTimerCount()).toBe(timers + 2);
  if (when === "after") await news();
  const send = vi.spyOn(parts.live, "send");
  await app.close();
  out.destroy();
  parts.sessions.change(() => bot.changed());
  await new Promise((resolve) => setImmediate(resolve));
  // What finish of live.ts gives its ended streams is over by then.
  vi.advanceTimersByTime(GATHER);
  expect([vi.getTimerCount(), send.mock.calls]).toEqual([0, []]);
});

test("the bot says whether this Specula has a public address, never which", async () => {
  const { set, report, read, parts } = await filled();
  set();
  report();
  for (const [publicUrl, hasAddress] of [[null, false], ["https://specula.example.org", true]] as const) {
    parts.config.publicUrl = publicUrl;
    for (const name of ["olivia", "nora"]) {
      const [, bot] = await read(name);
      expect([name, bot]).toMatchObject([name, { hasAddress }]);
      expect(JSON.stringify(bot)).not.toContain("example");
    }
  }
});

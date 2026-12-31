import { expect, test, vi } from "vitest";
import type { BotGuild } from "../../shared/bot.ts";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { CONFIRMED } from "./auth/sessions.ts";
import { LOGGER } from "./http/shield.ts";
import { buildApp } from "./app.ts";
import { browser, filledApp } from "./testAccounts.ts";

const id = (n: number) => String(n).padStart(18, "1");
const guild = (n: number): BotGuild => ({ id: id(n), name: `Guild ${n}`, mayBan: true, mayGiveRoles: true, channels: [{ id: id(n + 1), name: `general ${n}`, category: null, open: true }], roles: [{ id: id(n + 2), name: `Player ${n}`, canGive: true, power: false }] });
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
  const report = (guilds = [10, 20, 30].map(guild), name = "Specula") => bot.report({ tokenSetAt: bot.seen()!.tokenSetAt, state: "online", name, applicationId: id(9), guilds, away: [] });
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
  const all = { tokenSetAt: parts.bot.seen()!.tokenSetAt, state: "offline", name: "Specula", applicationId: id(9), guilds: [{ ...ten, servers: ["survival"] }, { ...twenty, servers: ["creative"] }, { ...thirty, servers: [] }] };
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

  const typed = () => page.call("POST", "/api/session/confirm", { password: "correct-horse-battery" });
  await typed();
  time.now++;
  expect(await put("the.second.one")).toEqual(DONE);
  // Another token is another bot.
  expect((await read("olivia"))[1]).toEqual({ tokenSetAt: time.now, state: "offline", name: null, applicationId: null, guilds: [] });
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
  expect(bot.seen()).toEqual({ tokenSetAt: second + 2, state: "offline", name: null, applicationId: null, guilds: [] });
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
  const out = bot.open({ destroy() {}, writableEnded: false, req: { socket: { destroyed: false } } } as unknown as Parameters<typeof bot.open>[0]);
  if (typeof out === "string") throw new Error("No stream");
  const next = () => JSON.parse(String(out.read())).token as string | null;
  const heard = [next()];
  for (const change of [() => put("the.first.one"), () => put("the.second.one"), () => remove()]) {
    await change();
    heard.push(next());
  }
  bot.close();
  expect(heard).toEqual([null, "the.first.one", "the.second.one", null]);
});

import { Client } from "discord.js";
import { expect, onTestFinished, test, vi } from "vitest";
import type { BotReport, Wanted } from "../../shared/bot.ts";
import type { Kept } from "./channels.ts";
import { settle, tick, until } from "../../shared/testTime.ts";
import { createDiscord } from "./discord.ts";
import { testDiscord, testGuild, testId } from "./testDiscord.ts";
import { stopTime } from "./testTime.ts";

const [ONE, TWO, THREE] = ["one", "two", "three"].map((name) => `made-up-${name}.of-the.bot-token`);

/** The real discord.js at a made up Discord. The time of both stands still until a test moves it. second is how long one takes for the bot, in ms. */
async function started(second = 1000) {
  const time = stopTime();
  const discord = await testDiscord();
  discord.bots.set(ONE, [testGuild(1), testGuild(2)]).set(TWO, [testGuild(3)]).set(THREE, []);
  const log: string[] = [];
  for (const name of ["log", "error", "warn"] as const) vi.spyOn(console, name).mockImplementation((...all) => void log.push(all.join(" ")));
  const clients: Client[] = [];
  let packets = 0;
  const { login } = Client.prototype;
  vi.spyOn(Client.prototype, "login").mockImplementation(function (this: Client, token) {
    clients.push(this.on("raw", () => void packets++));
    return login.call(this, token);
  });
  const told: (BotReport | null)[] = [];
  // The same twice in a row is no news, see backend.ts.
  const { want, close } = createDiscord({ tell: (report) => void (JSON.stringify(report) === JSON.stringify(told.at(-1)) || told.push(report)), keep: async (): Promise<Kept> => "kept", link: async () => null, told: async (): Promise<Kept> => "kept", isOpen: () => true }, discord.options, second);
  const bot = { close, want: (wanted: Pick<Wanted, "token" | "tokenSetAt"> & Partial<Wanted>) => want({ channels: [], remove: [], own: [], whitelist: [], states: [], messages: [], ...wanted }, true) };
  onTestFinished(async () => {
    await bot.close();
    discord.close();
  });
  const states = () => told.map((report) => report && `${report.tokenSetAt} ${report.state}`);
  return {
    ...time, discord, bot, told, states, log, clients,
    count: () => told.length,
    last: () => states().at(-1),
    tries: () => discord.asked.length,
    guilds: () => told.flatMap((report) => (report?.state === "online" ? [report.guilds.map(({ id }) => id)] : [])),
    /** Comes back once the bot has it. */
    async send(event: string, data: object) {
      const before = packets;
      discord.send(event, data);
      await until(() => packets > before);
      await tick();
    },
  };
}
/** In ms: more than the bot gathers changes for. */
const LOOK = 3000;

test("without a token it waits, with one it goes in, with another out and in, and without one out again", async () => {
  const { discord, bot, told, states, last, log, pass, becomes } = await started();
  bot.want({ token: null, tokenSetAt: null });
  await pass(LOOK);
  expect([states(), discord.asked]).toEqual([[null], []]);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(states, [null, "1 starting", "1 online"]);
  expect(told.at(-1)).toMatchObject({
    name: "Specula",
    applicationId: testId(8),
    guilds: [{ id: testId(1000), name: "Discord server 1", mayBan: true, mayGiveRoles: true, channels: [{ name: "general", category: null, open: true }], roles: [{ name: "Player", canGive: true, power: false }] }, { id: testId(2000) }],
  });
  // The same again changes nothing.
  bot.want({ token: ONE, tokenSetAt: 1 });
  await pass(LOOK);
  expect(discord.logins).toEqual([ONE]);
  bot.want({ token: TWO, tokenSetAt: 2 });
  await becomes(states, [null, "1 starting", "1 online", "2 starting", "2 online"]);
  await becomes(discord.online, [TWO]);
  // The same text that was stored again.
  bot.want({ token: TWO, tokenSetAt: 3 });
  await becomes(last, "3 online");
  bot.want({ token: null, tokenSetAt: null });
  await becomes(discord.online, []);
  expect([told.at(-1), discord.logins]).toEqual([null, [ONE, TWO, TWO]]);
  expect(log).toEqual(["The bot waits for its token: put it in on the Discord page of a server.", "Online in Discord. Discord servers: 2.", "Online in Discord. Discord servers: 1.", "Online in Discord. Discord servers: 1.", "The bot waits for its token: put it in on the Discord page of a server."]);
});

test("it asks Discord only for its Discord servers, and pings nobody", async () => {
  const { discord, bot, last, clients, becomes } = await started();
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(last, "1 online");
  expect(discord.intents).toEqual([1]);
  expect(clients[0].options.allowedMentions).toEqual({ parse: [] });
});

test.each([
  ["at the http side", false],
  ["at the gateway", true],
])("a token that Discord refuses %s is tried once, another one works", async (_, late) => {
  const { discord, bot, states, log, pass, becomes } = await started();
  discord.late = late;
  bot.want({ token: "made-up-wrong.of-the.bot-token", tokenSetAt: 1 });
  await becomes(states, ["1 starting", "1 refused"]);
  // Longer than the longest wait.
  await pass(700_000);
  expect([discord.asked.length, discord.logins.length, states().length]).toEqual([1, late ? 1 : 0, 2]);
  expect(log).toEqual(["Discord does not accept the token of the bot, it waits for another one."]);
  bot.want({ token: ONE, tokenSetAt: 2 });
  await becomes(states, ["1 starting", "1 refused", "2 starting", "2 online"]);
});

test("a token that Discord takes back while the bot is online is refused too", async () => {
  const { discord, bot, last, pass, becomes } = await started();
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(last, "1 online");
  discord.bots.clear();
  discord.drop(4004);
  await becomes(last, "1 refused");
  await pass(700_000);
  expect(discord.logins).toHaveLength(1);
});

test.each([
  ["the http side is broken", (discord: { broken: number }) => (discord.broken = 403), "DiscordAPIError, code 0, status 403, method GET"],
  ["the gateway closes each login", (discord: { closesWith: number }) => (discord.closesWith = 4000), "Error"],
  ["the gateway wants more shards", (discord: { closesWith: number }) => (discord.closesWith = 4011), "Error, code 4011"],
])("while %s it tries again with growing waits, and gets in afterwards", async (_, breaks, words) => {
  const { discord, bot, states, last, log, tries, pause, becomes } = await started();
  breaks(discord as never);
  bot.want({ token: ONE, tokenSetAt: 1 });
  // discord.js alone would come every 500 ms for good.
  for (const seconds of [5, 10, 20]) await pause(seconds * 1000, tries);
  expect(tries()).toBe(4);
  expect(Math.max(discord.logins.length, discord.connections)).toBeLessThanOrEqual(4);
  expect(new Set(states())).toEqual(new Set(["1 starting"]));
  expect(log).toEqual([`The bot cannot get into Discord, it goes on trying (${words}).`]);
  await pause(40_000, tries, () => void Object.assign(discord, { broken: 0, closesWith: 0 }));
  await becomes(last, "1 online");
  expect(discord.online()).toEqual([ONE]);
});

test("a token that is taken away between two tries is not tried again", async () => {
  const { discord, bot, log, tries, pass, becomes } = await started();
  discord.broken = 403;
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(() => log.length, 1);
  bot.want({ token: null, tokenSetAt: null });
  await pass(10_000);
  expect(tries()).toBe(1);
});

test("it never waits longer than 300 seconds, and starts from the beginning once it was online", async () => {
  const { discord, bot, last, tries, pause, becomes } = await started();
  discord.broken = 403;
  bot.want({ token: ONE, tokenSetAt: 1 });
  for (const seconds of [5, 10, 20, 40, 80, 160, 300]) await pause(seconds * 1000, tries);
  await pause(300_000, tries, () => (discord.broken = 0));
  await becomes(last, "1 online");
  discord.broken = 403;
  discord.drop(4011);
  for (const seconds of [5, 10]) await pause(seconds * 1000, tries);
});

test.each([
  ["the http call", "slow"],
  ["the hello of the gateway", "slowHello"],
] as const)("only the newest token counts when it changes twice during %s", async (_, which) => {
  const { discord, bot, states, last, guilds, drift, becomes } = await started();
  discord[which] = 300;
  for (const [n, token] of [ONE, TWO, THREE].entries()) {
    bot.want({ token, tokenSetAt: n + 1 });
    await becomes(() => (which === "slow" ? discord.asked.length : discord.connections), n + 1);
    // The end of an open connection is another one than that of a half open one.
    await settle();
  }
  await becomes(last, "3 online", 1000);
  // discord.js would connect what it has just destroyed again after half a second.
  await drift(1200);
  expect([discord.logins, discord.online()]).toEqual([[THREE], [THREE]]);
  expect([states(), guilds()]).toEqual([["1 starting", "2 starting", "3 starting", "3 online"], [[]]]);
});

test("a login that takes too long is given up and tried again", async () => {
  const { discord, bot, last, log, tries, pass, drift, pause, becomes } = await started(2);
  discord.slow = 400;
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(tries, 1);
  await pass(239);
  expect(log).toEqual([]);
  await pass(1);
  expect(log).toEqual(["The bot cannot get into Discord, it goes on trying (Error)."]);
  discord.slow = 0;
  await pause(10, tries);
  await becomes(last, "1 online");
  await drift(600);
  expect([discord.logins, discord.online()]).toEqual([[ONE], [ONE]]);
});

const publics = (told: (BotReport | null)[]) => told.flatMap((report) => (report?.state === "online" ? [report.isPublic] : []));

test("whether everyone can add the bot is told after the login, and again when it is switched in Discord", async () => {
  const { discord, bot, told, log, pass, becomes } = await started();
  const asked = () => discord.askedPublic.length;
  discord.isPublic.set(ONE, true);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(() => publics(told), [null, true], LOOK);
  discord.isPublic.set(ONE, false);
  // Once in 60 seconds.
  await pass(50_000);
  expect(asked()).toBe(1);
  await becomes(() => publics(told), [null, true, false], 15_000);
  // The same again is no news.
  await pass(60_000);
  expect([asked(), publics(told).length, log.length]).toEqual([3, 3, 1]);
  // Nobody asks for a token that is gone.
  bot.want({ token: null, tokenSetAt: null });
  await pass(200_000);
  expect(asked()).toBe(3);
});

test.each([500, 403, 401])("while Discord answers only that with %i the bot goes on and what was known stays", async (status) => {
  const { discord, bot, told, log, send, pass, becomes } = await started();
  discord.isPublic.set(ONE, true);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(() => publics(told), [null, true], LOOK);
  discord.hidesPublic = status;
  for (const times of [2, 3, 4]) {
    await pass(60_000);
    await becomes(() => discord.askedPublic.length, times);
  }
  await send("USER_UPDATE", { id: testId(1), username: "Mossbot" });
  await pass(LOOK);
  expect(told.at(-1)).toMatchObject({ state: "online", name: "Mossbot", isPublic: true });
  // It still has its token for everything else.
  bot.want({ token: ONE, tokenSetAt: 1, channels: [{ guild: testId(1000), server: null, kind: "category", name: null, id: null }, { guild: testId(1000), server: "survival", kind: "log", name: "Survival", id: null }] });
  await becomes(() => discord.calls.length, 2, LOOK);
  expect([log.slice(1), discord.online(), discord.logins]).toEqual([[expect.stringMatching(new RegExp(`^Discord did not say whether everyone can add the bot, it asks again \\(.*status ${status}, method GET\\)\\.$`))], [ONE], [ONE]]);
  Object.assign(discord, { hidesPublic: 0 });
  discord.isPublic.set(ONE, false);
  await becomes(() => publics(told).at(-1), false, 65_000);
});

test("the bot is online although that answer never comes, and says nothing of it for another token", async () => {
  const { discord, bot, told, states, last, send, pass, becomes } = await started();
  discord.hidesPublic = "cut";
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(states, ["1 starting", "1 online"]);
  await send("USER_UPDATE", { id: testId(1), username: "Mossbot" });
  await becomes(() => publics(told), [null, null], LOOK);
  discord.hidesPublic = 0;
  discord.isPublic.set(TWO, true);
  bot.want({ token: TWO, tokenSetAt: 2 });
  await becomes(() => publics(told), [null, null, null, true], LOOK);
  // Nothing is known of this one.
  bot.want({ token: THREE, tokenSetAt: 3 });
  await becomes(last, "3 online");
  await pass(LOOK);
  expect(publics(told)).toEqual([null, null, null, true, null]);
});

test("changes in Discord make one report, and nothing else does", async () => {
  const { send, bot, told, count, pass, becomes } = await started();
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(count, 2);
  // The first look after the login.
  await pass(LOOK);
  const before = told.length;
  const id = testId(1000);
  for (let n = 0; n < 20; n++) await send("CHANNEL_UPDATE", { id: testId(1003), guild_id: id, name: `talk-${n}`, type: 0, position: 0, permission_overwrites: [] });
  await send("GUILD_ROLE_CREATE", { guild_id: id, role: { id: testId(1010), name: "Team", position: 1, permissions: "2", managed: false, color: 0 } });
  await send("GUILD_DELETE", { id: testId(2000) });
  await send("GUILD_CREATE", testGuild(5));
  await pass(1000);
  expect(told).toHaveLength(before);
  await becomes(count, before + 1, LOOK);
  expect(told.at(-1)).toMatchObject({ guilds: [{ channels: [{ name: "talk-19" }], roles: [{ name: "Player" }, { name: "Team", power: true }] }, { name: "Discord server 5" }] });
  // Its own rights: without its role it may do nothing.
  await send("GUILD_MEMBER_UPDATE", { guild_id: id, user: { id: testId(1), username: "Specula" }, roles: [], joined_at: "2026-01-01T00:00:00Z" });
  await becomes(count, before + 2, LOOK);
  expect(told.at(-1)).toMatchObject({ guilds: [{ mayBan: false, mayGiveRoles: false }, {}] });
  await pass(LOOK);
  expect(told).toHaveLength(before + 2);
});

const [player, own] = [1001, 1].map(testId);
const at = { guild_id: testId(1000) };
const channel = (n: number, more = {}) => ({ ...at, id: testId(n), name: "general", type: 0, position: 1, permission_overwrites: [], ...more });
const role = (id: string, permissions: string) => ({ ...at, role: { id, name: "Player", position: 1, permissions, managed: false, color: 0 } });
const me = (roles: string[]) => ({ user: { id: own, username: "Specula" }, roles, joined_at: "2026-01-01T00:00:00Z" });
const guilds = (first: object, ...more: object[]) => ({ guilds: [first, ...(more.length ? more : [{}])] });
/** Of a kind that discord.js does not know. */
const strange = channel(1005, { type: 99, permission_overwrites: [{ id: player, type: 0, allow: "8192", deny: "0" }] });
test.each<[string, string, object, object]>([
  ["a new channel", "CHANNEL_CREATE", channel(1004), guilds({ channels: [{ name: "general" }, { name: "general" }] })],
  ["a channel that is gone", "CHANNEL_DELETE", channel(1003), guilds({ channels: [] })],
  ["a role with power in a channel of an unknown kind", "CHANNEL_CREATE", strange, guilds({ roles: [{ power: true }] })],
  ["a channel that becomes one", "CHANNEL_UPDATE", { ...strange, id: testId(1003) }, guilds({ roles: [{ power: true }] })],
  ["a role that gets power", "GUILD_ROLE_UPDATE", role(player, "8"), guilds({ roles: [{ power: true }] })],
  ["a new role", "GUILD_ROLE_CREATE", role(testId(1010), "0"), guilds({ roles: [{ id: player }, { id: testId(1010) }] })],
  ["a role that is gone", "GUILD_ROLE_DELETE", { ...at, role_id: player }, guilds({ roles: [] })],
  ["another name of the Discord server", "GUILD_UPDATE", { ...testGuild(1), name: "Mossfox" }, guilds({ name: "Mossfox" })],
  ["a new Discord server", "GUILD_CREATE", testGuild(8), guilds({}, {}, { name: "Discord server 8" })],
  ["one that it left", "GUILD_DELETE", { id: testId(1000) }, { guilds: [{ name: "Discord server 7" }] }],
  ["the end of an outage", "GUILD_CREATE", testGuild(6), { ...guilds({}, { name: "Discord server 6" }, {}), away: [] }],
  ["its own member that was missing", "GUILD_MEMBER_UPDATE", { ...me([testId(7002)]), guild_id: testId(7000) }, guilds({}, { mayBan: true })],
  ["its own name", "USER_UPDATE", { id: own, username: "Mossbot" }, { name: "Mossbot" }],
])("%s is told", async (_, event, data, seen) => {
  const { discord, send, bot, told, count, pass, becomes } = await started();
  discord.bots.set(ONE, [testGuild(1), { id: testId(6000), unavailable: true } as never, testGuild(7, { members: [] })]);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(count, 2);
  // The first look after the login.
  await pass(LOOK);
  expect(told.slice(1)).toMatchObject([{ name: "Specula", guilds: [{}, { mayBan: false }], away: [testId(6000)] }]);
  await send(event, data);
  await becomes(count, 3, LOOK);
  expect(told[2]).toMatchObject({ name: "Specula", away: [testId(6000)], ...seen });
});

test("an outage while it is online changes nothing", async () => {
  const { send, bot, told, count, pass, becomes } = await started();
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(count, 2);
  await send("GUILD_DELETE", { id: testId(1000), unavailable: true });
  await pass(LOOK);
  expect(told).toHaveLength(2);
});

test.each<[string, [string, object][]]>([
  ["deleted", [["CHANNEL_DELETE", strange]]],
  ["gone after an outage", [["GUILD_DELETE", { id: testId(1000), unavailable: true }], ["GUILD_CREATE", testGuild(1)]]],
  ["one that is known", [["CHANNEL_UPDATE", { ...strange, type: 13, permission_overwrites: [] }]]],
])("a channel of an unknown kind counts until it is %s", async (_, events) => {
  const { discord, send, bot, told, count, becomes } = await started();
  discord.bots.set(ONE, [testGuild(1, { channels: [...(testGuild(1).channels as object[]), strange] })]);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(count, 2);
  expect(told[1]).toMatchObject({ guilds: [{ roles: [{ power: true }] }] });
  for (const [event, data] of events) await send(event, data);
  await becomes(count, 3, LOOK);
  expect(told[2]).toMatchObject({ guilds: [{ roles: [{ power: false }] }] });
});

test("a change of a channel that names no rights leaves them as they were", async () => {
  const { discord, send, bot, told, count, becomes } = await started();
  discord.bots.set(ONE, [testGuild(1, { channels: [strange] })]);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(count, 2);
  await send("CHANNEL_UPDATE", { ...strange, permission_overwrites: undefined });
  await send("USER_UPDATE", { id: own, username: "Mossbot" });
  await becomes(count, 3, LOOK);
  expect(told[2]).toMatchObject({ name: "Mossbot", guilds: [{ roles: [{ power: true }] }] });
});

test("a lost connection that comes back is no other login, one that stays away is starting", async () => {
  // Gathers for a shorter time than the half second discord.js waits, so the report says it.
  const { discord, bot, last, drift, becomes } = await started(20);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(last, "1 online");
  discord.drop(4000);
  await becomes(last, "1 starting", 100);
  await becomes(() => discord.connections, 2, 600);
  await becomes(last, "1 online", 100);
  // Longer than it may stay away.
  await drift(2500);
  // Not asked again: discord.js went on where it was.
  expect([discord.asked.length, discord.online()]).toEqual([1, [ONE]]);
});

test("a lost connection that does not come back is a new login", async () => {
  const { discord, bot, last, log, drift, becomes } = await started(10);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(last, "1 online");
  discord.closesWith = 4000;
  discord.drop(4000);
  await becomes(() => log.includes("The bot cannot get into Discord, it goes on trying (Error)."), true, 1300);
  discord.closesWith = 0;
  await becomes(last, "1 online", 1000);
  await drift(700);
  expect([discord.asked.length > 1, discord.online()]).toEqual([true, [ONE]]);
});

test("a token that is taken away while Discord is lost is not logged in again", async () => {
  const { discord, bot, last, drift, becomes } = await started();
  bot.want({ token: ONE, tokenSetAt: 1 });
  await becomes(last, "1 online");
  discord.drop(4000);
  await becomes(discord.online, []);
  await drift(100);
  bot.want({ token: null, tokenSetAt: null });
  await drift(1000);
  expect([discord.logins, discord.online(), discord.connections]).toEqual([[ONE], [], 1]);
});

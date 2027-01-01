import { Client } from "discord.js";
import { expect, onTestFinished, test, vi } from "vitest";
import type { BotReport, Wanted } from "../../shared/bot.ts";
import type { Kept } from "./channels.ts";
import { createDiscord } from "./discord.ts";
import { testDiscord, testGuild, testId } from "./testDiscord.ts";

const [ONE, TWO, THREE] = ["one", "two", "three"].map((name) => `made-up-${name}.of-the.bot-token`);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The real discord.js at a made up Discord. second is how long one takes for the bot, in ms. */
async function started(second = 20) {
  const discord = await testDiscord();
  discord.bots.set(ONE, [testGuild(1), testGuild(2)]).set(TWO, [testGuild(3)]).set(THREE, []);
  const log: string[] = [];
  for (const name of ["log", "error", "warn"] as const) vi.spyOn(console, name).mockImplementation((...all) => void log.push(all.join(" ")));
  const told: (BotReport | null)[] = [];
  // The same twice in a row is no news, see backend.ts.
  const { want, close } = createDiscord({ tell: (report) => void (JSON.stringify(report) === JSON.stringify(told.at(-1)) || told.push(report)), keep: async (): Promise<Kept> => "kept" }, discord.options, second);
  const bot = { close, want: (wanted: Pick<Wanted, "token" | "tokenSetAt"> & Partial<Wanted>) => want({ channels: [], remove: [], own: [], ...wanted }) };
  onTestFinished(async () => {
    await bot.close();
    discord.close();
  });
  const states = () => told.map((report) => report && `${report.tokenSetAt} ${report.state}`);
  return { discord, bot, told, states, log, guilds: () => told.flatMap((report) => (report?.state === "online" ? [report.guilds.map(({ id }) => id)] : [])) };
}

test("without a token it waits, with one it goes in, with another out and in, and without one out again", async () => {
  const { discord, bot, told, states, log } = await started();
  bot.want({ token: null, tokenSetAt: null });
  await wait(50);
  expect([states(), discord.asked]).toEqual([[null], []]);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(states).toEqual([null, "1 starting", "1 online"]);
  expect(told.at(-1)).toMatchObject({
    name: "Specula",
    applicationId: testId(8),
    guilds: [{ id: testId(1000), name: "Discord server 1", mayBan: true, mayGiveRoles: true, channels: [{ name: "general", category: null, open: true }], roles: [{ name: "Player", canGive: true, power: false }] }, { id: testId(2000) }],
  });
  // The same again changes nothing.
  bot.want({ token: ONE, tokenSetAt: 1 });
  await wait(50);
  expect(discord.logins).toEqual([ONE]);
  bot.want({ token: TWO, tokenSetAt: 2 });
  await expect.poll(states).toEqual([null, "1 starting", "1 online", "2 starting", "2 online"]);
  await expect.poll(discord.online).toEqual([TWO]);
  // The same text that was stored again.
  bot.want({ token: TWO, tokenSetAt: 3 });
  await expect.poll(() => states().at(-1)).toBe("3 online");
  bot.want({ token: null, tokenSetAt: null });
  await expect.poll(discord.online).toEqual([]);
  expect([told.at(-1), discord.logins]).toEqual([null, [ONE, TWO, TWO]]);
  expect(log).toEqual(["The bot waits for its token: put it in on the Discord page of a server.", "Online in Discord. Discord servers: 2.", "Online in Discord. Discord servers: 1.", "Online in Discord. Discord servers: 1.", "The bot waits for its token: put it in on the Discord page of a server."]);
});

test("it asks Discord only for its Discord servers, and pings nobody", async () => {
  const { discord, bot, states } = await started();
  const login = vi.spyOn(Client.prototype, "login");
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(states).toContain("1 online");
  expect(discord.intents).toEqual([1]);
  expect((login.mock.contexts[0] as Client).options.allowedMentions).toEqual({ parse: [] });
  login.mockRestore();
});

test.each([
  ["at the http side", false],
  ["at the gateway", true],
])("a token that Discord refuses %s is tried once, another one works", async (_, late) => {
  const { discord, bot, states, log } = await started(1);
  discord.late = late;
  bot.want({ token: "made-up-wrong.of-the.bot-token", tokenSetAt: 1 });
  await expect.poll(states).toEqual(["1 starting", "1 refused"]);
  // Longer than the longest wait.
  await wait(700);
  expect([discord.asked.length, discord.logins.length, states().length]).toEqual([1, late ? 1 : 0, 2]);
  expect(log).toEqual(["Discord does not accept the token of the bot, it waits for another one."]);
  bot.want({ token: ONE, tokenSetAt: 2 });
  await expect.poll(states).toEqual(["1 starting", "1 refused", "2 starting", "2 online"]);
});

test("a token that Discord takes back while the bot is online is refused too", async () => {
  const { discord, bot, states } = await started(1);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(states).toContain("1 online");
  discord.bots.clear();
  discord.drop(4004);
  await expect.poll(() => states().at(-1)).toBe("1 refused");
  await wait(700);
  expect(discord.logins).toHaveLength(1);
});

test.each([
  ["the http side is broken", (discord: { broken: number }) => (discord.broken = 403), "DiscordAPIError, code 0, status 403, method GET"],
  ["the gateway closes each login", (discord: { closesWith: number }) => (discord.closesWith = 4000), "Error"],
  ["the gateway wants more shards", (discord: { closesWith: number }) => (discord.closesWith = 4011), "Error, code 4011"],
])("while %s it tries again with growing waits, and gets in afterwards", async (_, breaks, words) => {
  const { discord, bot, states, log } = await started(20);
  breaks(discord as never);
  bot.want({ token: ONE, tokenSetAt: 1 });
  // Waits of 100, 200 and 400 ms. discord.js alone would come every 500 ms for good.
  await wait(1000);
  expect(discord.asked.length).toBeGreaterThanOrEqual(3);
  expect(discord.asked.length).toBeLessThanOrEqual(4);
  expect(discord.logins.length).toBeLessThanOrEqual(4);
  expect(new Set(states())).toEqual(new Set(["1 starting"]));
  expect(log).toEqual([`The bot cannot get into Discord, it goes on trying (${words}).`]);
  Object.assign(discord, { broken: 0, closesWith: 0 });
  await expect.poll(() => states().at(-1), { timeout: 5000 }).toBe("1 online");
  expect(discord.online()).toEqual([ONE]);
});

test("it never waits longer than 300 seconds, and starts from the beginning once it was online", async () => {
  const second = 2;
  const { discord, bot, states } = await started(second);
  discord.broken = 403;
  bot.want({ token: ONE, tokenSetAt: 1 });
  const waits = () => discord.askedAt.slice(1).map((at, n) => (at - discord.askedAt[n]) / second);
  await expect.poll(() => waits().length, { timeout: 8000 }).toBe(8);
  for (const [n, least] of [5, 10, 20, 40, 80, 160, 300, 300].entries()) expect([n, waits()[n] >= least - 1 && waits()[n] < least + 100]).toEqual([n, true]);
  discord.broken = 0;
  await expect.poll(() => states().at(-1), { timeout: 3000 }).toBe("1 online");
  discord.broken = 403;
  const before = discord.asked.length;
  discord.drop(4011);
  await expect.poll(() => discord.asked.length).toBeGreaterThan(before + 2);
  expect(Math.max(...waits().slice(before, before + 2))).toBeLessThan(120);
});

test.each([
  ["the http call", "slow"],
  ["the hello of the gateway", "slowHello"],
] as const)("only the newest token counts when it changes twice during %s", async (_, which) => {
  const { discord, bot, states, guilds } = await started();
  discord[which] = 300;
  bot.want({ token: ONE, tokenSetAt: 1 });
  await wait(100);
  bot.want({ token: TWO, tokenSetAt: 2 });
  await wait(100);
  bot.want({ token: THREE, tokenSetAt: 3 });
  await expect.poll(() => states().at(-1)).toBe("3 online");
  // discord.js would connect what it has just destroyed again after half a second.
  await wait(1200);
  expect([discord.logins, discord.online()]).toEqual([[THREE], [THREE]]);
  expect([states(), guilds()]).toEqual([["1 starting", "2 starting", "3 starting", "3 online"], [[]]]);
});

test("a login that takes too long is given up and tried again", async () => {
  const { discord, bot, states, log } = await started(2);
  discord.slow = 400;
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(() => log).toEqual(["The bot cannot get into Discord, it goes on trying (Error)."]);
  discord.slow = 0;
  await expect.poll(() => states().at(-1), { timeout: 5000 }).toBe("1 online");
  await wait(600);
  expect([discord.logins, discord.online()]).toEqual([[ONE], [ONE]]);
});

test("changes in Discord make one report, and nothing else does", async () => {
  const { discord, bot, told } = await started(100);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(() => told.length).toBe(2);
  // The first look after the login.
  await wait(300);
  const before = told.length;
  const id = testId(1000);
  for (let n = 0; n < 20; n++) discord.send("CHANNEL_UPDATE", { id: testId(1003), guild_id: id, name: `talk-${n}`, type: 0, position: 0, permission_overwrites: [] });
  discord.send("GUILD_ROLE_CREATE", { guild_id: id, role: { id: testId(1010), name: "Team", position: 1, permissions: "2", managed: false, color: 0 } });
  discord.send("GUILD_DELETE", { id: testId(2000) });
  discord.send("GUILD_CREATE", testGuild(5));
  await wait(100);
  expect(told).toHaveLength(before);
  await expect.poll(() => told.length).toBe(before + 1);
  expect(told.at(-1)).toMatchObject({ guilds: [{ channels: [{ name: "talk-19" }], roles: [{ name: "Player" }, { name: "Team", power: true }] }, { name: "Discord server 5" }] });
  // Its own rights: without its role it may do nothing.
  discord.send("GUILD_MEMBER_UPDATE", { guild_id: id, user: { id: testId(1), username: "Specula" }, roles: [], joined_at: "2026-01-01T00:00:00Z" });
  await expect.poll(() => told.length).toBe(before + 2);
  expect(told.at(-1)).toMatchObject({ guilds: [{ mayBan: false, mayGiveRoles: false }, {}] });
  await wait(400);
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
  const { discord, bot, told } = await started();
  discord.bots.set(ONE, [testGuild(1), { id: testId(6000), unavailable: true } as never, testGuild(7, { members: [] })]);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(() => told.length).toBe(2);
  // The first look after the login.
  await wait(150);
  expect(told.slice(1)).toMatchObject([{ name: "Specula", guilds: [{}, { mayBan: false }], away: [testId(6000)] }]);
  discord.send(event, data);
  await expect.poll(() => told.length).toBe(3);
  expect(told[2]).toMatchObject({ name: "Specula", away: [testId(6000)], ...seen });
});

test("an outage while it is online changes nothing", async () => {
  const { discord, bot, told } = await started();
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(() => told.length).toBe(2);
  discord.send("GUILD_DELETE", { id: testId(1000), unavailable: true });
  await wait(150);
  expect(told).toHaveLength(2);
});

test.each<[string, [string, object][]]>([
  ["deleted", [["CHANNEL_DELETE", strange]]],
  ["gone after an outage", [["GUILD_DELETE", { id: testId(1000), unavailable: true }], ["GUILD_CREATE", testGuild(1)]]],
  ["one that is known", [["CHANNEL_UPDATE", { ...strange, type: 13, permission_overwrites: [] }]]],
])("a channel of an unknown kind counts until it is %s", async (_, events) => {
  const { discord, bot, told } = await started();
  discord.bots.set(ONE, [testGuild(1, { channels: [...(testGuild(1).channels as object[]), strange] })]);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(() => told.length).toBe(2);
  expect(told[1]).toMatchObject({ guilds: [{ roles: [{ power: true }] }] });
  for (const [event, data] of events) discord.send(event, data);
  await expect.poll(() => told.length).toBe(3);
  expect(told[2]).toMatchObject({ guilds: [{ roles: [{ power: false }] }] });
});

test("a change of a channel that names no rights leaves them as they were", async () => {
  const { discord, bot, told } = await started();
  discord.bots.set(ONE, [testGuild(1, { channels: [strange] })]);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(() => told.length).toBe(2);
  discord.send("CHANNEL_UPDATE", { ...strange, permission_overwrites: undefined });
  discord.send("USER_UPDATE", { id: own, username: "Mossbot" });
  await expect.poll(() => told.length).toBe(3);
  expect(told[2]).toMatchObject({ name: "Mossbot", guilds: [{ roles: [{ power: true }] }] });
});

test("a lost connection that comes back is no other login, one that stays away is starting", async () => {
  const { discord, bot, states } = await started();
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(states).toContain("1 online");
  discord.drop(4000);
  await expect.poll(() => states().at(-1)).toBe("1 starting");
  await expect.poll(() => states().at(-1), { timeout: 3000 }).toBe("1 online");
  // Not asked again: discord.js went on where it was.
  expect([discord.asked.length, discord.online()]).toEqual([1, [ONE]]);
});

test("a lost connection that does not come back is a new login", async () => {
  const { discord, bot, states, log } = await started(10);
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(states).toContain("1 online");
  discord.closesWith = 4000;
  discord.drop(4000);
  await expect.poll(() => log, { timeout: 4000 }).toContain("The bot cannot get into Discord, it goes on trying (Error).");
  discord.closesWith = 0;
  await expect.poll(() => states().at(-1), { timeout: 4000 }).toBe("1 online");
  await wait(700);
  expect([discord.asked.length > 1, discord.online()]).toEqual([true, [ONE]]);
});

test("a token that is taken away while Discord is lost is not logged in again", async () => {
  const { discord, bot, states } = await started();
  bot.want({ token: ONE, tokenSetAt: 1 });
  await expect.poll(states).toContain("1 online");
  discord.drop(4000);
  await wait(100);
  bot.want({ token: null, tokenSetAt: null });
  await wait(1000);
  expect([discord.logins, discord.online(), discord.connections]).toEqual([[ONE], [], 1]);
});

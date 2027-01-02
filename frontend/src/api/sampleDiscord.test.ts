import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { bansIn, DEFAULT_SERVER_DISCORD, extraRights, inviteUrl, readServerDiscord, roleProblem, sameNamed, takesReports, takesRequests } from "./discord";
import { createSample } from "./sample";
import { typed } from "./testOwn";
import type { ServerEvent } from "./types";

const as = (name: string) => localStorage.setItem("specula-sample-session", ["admin", "owner"].includes(name) ? JSON.stringify({ name, admin: true, typedAt: Date.now() }) : name);

beforeEach(() => {
  vi.useFakeTimers();
  as("owner");
});
afterEach(() => vi.useRealTimers());

function setup() {
  const { api, hands } = createSample();
  const settle = async <T>(work: Promise<T>, ms = 500) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(ms)]))[0];
  const guilds = async () => (await api.discord())!.guilds;
  return { api, hands, settle, guilds };
}

test("the invite asks for exactly what the page names", () => {
  const { searchParams, origin } = new URL(inviteUrl("42"));
  expect([origin, ...["client_id", "scope", "permissions"].map((key) => searchParams.get(key))]).toEqual(["https://discord.com", "42", "bot applications.commands", String(16 + 1024 + 2048 + 1048576)]);
});

test("a link for a right asks for each one that is on or held there, or opening it takes that away", async () => {
  const guild = (await setup().guilds())[1];
  const asks = (held: object, on: object) => Number(new URL(inviteUrl("42", extraRights({ ...guild, mayBan: false, mayGiveRoles: false, ...held }, { ...DEFAULT_SERVER_DISCORD, ...on }))).searchParams.get("permissions"));
  const [usual, ban, roles] = [1051664, 4, 268435456];
  expect([asks({}, {}), asks({}, { ban: true }), asks({}, { giveRole: true }), asks({}, { ban: true, giveRole: true })]).toEqual([usual, usual + ban, usual + roles, usual + ban + roles]);
  expect([asks({ mayBan: true }, { giveRole: true }), asks({ mayGiveRoles: true }, { ban: true }), asks({ mayBan: true, mayGiveRoles: true }, {})]).toEqual(Array(3).fill(usual + ban + roles));
});

test("a link for a right opens only the Discord server it was made for, or another one gets or loses rights", async () => {
  const [guild] = await setup().guilds();
  const ask = (url: string) => Object.fromEntries(new URL(url).searchParams);
  expect(ask(inviteUrl("42", extraRights(guild, DEFAULT_SERVER_DISCORD)))).toMatchObject({ guild_id: guild.id, disable_guild_select: "true" });
  expect(Object.keys(ask(inviteUrl("42")))).toEqual(["client_id", "scope", "permissions"]);
  // Both ids come from the bot, they add nothing to the link.
  expect(ask(inviteUrl("42&permissions=8", extraRights({ ...guild, id: "1&permissions=8#" }, DEFAULT_SERVER_DISCORD)))).toMatchObject({ client_id: "42&permissions=8", guild_id: "1&permissions=8#", permissions: "269487124" });
});

test("a token never comes back, not from the bot, an event or the storage", async () => {
  const { api, settle } = setup();
  const events: ServerEvent[] = [];
  const stop = api.connect((event) => void events.push(event));
  expect(await settle(api.setDiscordToken("s3cret.s3cret.s3cret"))).toBeUndefined();
  expect(await api.discord()).toMatchObject({ state: "starting", tokenSetAt: expect.any(Number) });
  await vi.advanceTimersByTimeAsync(2000);
  expect(await api.discord()).toMatchObject({ state: "online" });
  expect(events.filter((e) => e.type === "discord")).toHaveLength(2);
  expect(JSON.stringify([await api.discord(), events, { ...localStorage }])).not.toContain("s3cret");
  stop();
});

test("one that Discord refuses says so, and what the old one waited for is dropped", async () => {
  const { api, settle } = setup();
  await settle(api.setDiscordToken("wrong.one.here"), 3000);
  expect(await api.discord()).toMatchObject({ state: "refused" });
  await settle(api.setDiscordToken("a.good.one"));
  await settle(api.removeDiscordToken());
  await vi.advanceTimersByTimeAsync(5000);
  expect(await api.discord()).toBeNull();
  expect(await settle(api.removeDiscordToken())).toBeInstanceOf(Error);
  expect(await settle(api.setDiscordToken("no token"))).toBeInstanceOf(Error);
  expect(await api.discord()).toBeNull();
});

test("the first token needs no password, and nobody who manages nothing gets near the bot or hears of it", async () => {
  const { api, hands, settle } = setup();
  await settle(api.removeDiscordToken());
  hands.expirePassword();
  expect(await settle(api.setDiscordToken("a.b.c"))).toBeUndefined();
  for (const name of ["mira", "jonas"]) {
    as(name);
    const events: string[] = [];
    const stop = api.connect(({ type }) => void events.push(type));
    expect(await settle(api.discord())).toMatchObject({ message: "Not allowed" });
    for (const work of [() => api.setDiscordToken("a.b.c"), api.removeDiscordToken]) expect(await settle(work())).toMatchObject({ code: "forbidden" });
    hands.showBot("offline");
    expect(events).not.toContain("discord");
    stop();
  }
});

test("only the main owner sets or removes the token, an overall admin and another owner hear the backend's no", async () => {
  const { api, hands, settle } = setup();
  const refused = async () => {
    const before = await api.discord();
    for (const work of [() => api.setDiscordToken("a.b.c"), api.removeDiscordToken]) expect(await settle(work())).toMatchObject({ code: "forbidden" });
    expect(await api.discord()).toEqual(before);
  };
  expect(await settle(api.setDiscordToken("no token"))).toMatchObject({ code: "invalid" });
  for (const name of ["admin", "nora"]) {
    as(name);
    await refused();
  }
  as("owner");
  expect(await settle(api.giveOwner("a4", typed("long enough")))).toEqual(expect.any(Number));
  as("admin");
  await refused();
  // Whoever hands over loses it, and the next one has it.
  as("owner");
  const late = api.setDiscordToken("a.b.c");
  hands.moveOwner();
  expect(await settle(late)).toMatchObject({ code: "forbidden" });
  await refused();
  as("admin");
  expect(await settle(api.removeDiscordToken())).toBeUndefined();
  expect(await settle(api.removeDiscordToken())).toMatchObject({ code: "unknown" });
});

test("a server is tied only to a Discord server the bot is in, several can share one, and it lets go when it is removed", async () => {
  const { api, hands, settle, guilds } = setup();
  const [first, second] = await guilds();
  const save = (id: string, discord: object) => settle(api.saveSettings(id, { discord }));
  expect([first.servers, second.servers]).toEqual([["survival"], []]);
  expect(await save("creative", { guild: "999" })).toBeInstanceOf(Error);
  expect(await save("creative", { guild: first.id, whitelist: "yes" })).toBeInstanceOf(Error);
  expect(await save("creative", { events: { started: true } })).toBeInstanceOf(Error);
  expect((await api.settings("creative")).discord).toEqual(DEFAULT_SERVER_DISCORD);
  expect(await save("creative", { guild: first.id, whitelist: false })).toMatchObject({ discord: { guild: first.id, whitelist: false, status: true } });
  expect((await guilds())[0].servers).toEqual(["survival", "creative"]);
  // The bot was thrown out there: the rest can still be saved, and it is not in the way.
  hands.showBot("alone");
  expect(await save("creative", { status: false })).toMatchObject({ discord: { guild: first.id, status: false } });
  hands.showBot("online");
  await settle(api.removeServer("creative"));
  expect((await guilds())[0].servers).toEqual(["survival"]);
  await settle(api.removeDiscordToken());
  expect((await api.settings("survival")).discord.guild).toBe(first.id);
});

test("messages go only to a channel the bot named, one that is gone stays, and another Discord server ends it", async () => {
  const { api, hands, settle, guilds } = setup();
  const [first, second] = await guilds();
  const save = (discord: object) => settle(api.saveSettings("survival", { discord }));
  const saved = async () => (await api.settings("survival")).discord.channel;
  expect(await saved()).toBeNull();
  for (const channel of ["999", "#general", second.channels[0].id, undefined, 7]) expect(await save({ channel })).toBeInstanceOf(Error);
  expect(await saved()).toBeNull();
  const { id } = first.channels[1];
  expect(await save({ channel: id })).toMatchObject({ discord: { channel: id } });
  hands.loseChannel("survival");
  expect((await guilds())[0].channels.map((one) => one.id)).not.toContain(id);
  expect(await save({ status: false })).toMatchObject({ discord: { channel: id, status: false } });
  // Another one and back: it is not there to pick.
  await save({ channel: null });
  expect(await save({ channel: id })).toBeInstanceOf(Error);
  await save({ channel: first.channels[2].id });
  expect(await save({ guild: second.id })).toMatchObject({ discord: { guild: second.id, channel: null } });
  expect(await save({ guild: first.id, channel: first.channels[2].id })).toMatchObject({ discord: { channel: first.channels[2].id } });
  expect(await save({ guild: null })).toMatchObject({ discord: { guild: null, channel: null } });
});

test("players get only a role without power that the bot named, and another Discord server ends it", async () => {
  const { api, settle, guilds } = setup();
  const [first, second] = await guilds();
  const named = (name: string) => first.roles.find((role) => role.name === name)!.id;
  const save = (discord: object) => settle(api.saveSettings("survival", { discord }));
  const saved = async () => (await api.settings("survival")).discord;
  expect(await saved()).toMatchObject({ giveRole: false, role: null });
  for (const role of [named("Moderator"), named("Admin"), second.roles[0].id, "999", "Player", undefined, 7]) expect(await save({ giveRole: true, role }), String(role)).toBeInstanceOf(Error);
  for (const giveRole of [undefined, "yes", null]) expect(await save({ giveRole })).toBeInstanceOf(Error);
  as("mira");
  expect(await save({ giveRole: true })).toMatchObject({ message: "Not allowed" });
  as("admin");
  expect(await saved()).toMatchObject({ giveRole: false, role: null });
  expect(await save({ giveRole: true, role: named("Player") })).toMatchObject({ discord: { giveRole: true, role: named("Player") } });
  // It can still be moved in Discord.
  expect(await save({ role: named("Founder") })).toMatchObject({ discord: { role: named("Founder") } });
  expect(await save({ guild: second.id })).toMatchObject({ discord: { giveRole: true, role: null } });
  expect(await save({ guild: first.id, role: named("Player") })).toMatchObject({ discord: { role: named("Player") } });
});

test("a saved role that is too high, gets power or is gone stays, and says which of these it is", async () => {
  const { api, hands, settle } = setup();
  const state = async () => {
    const { discord } = await api.settings("survival");
    return [discord.role, roleProblem(await api.discord(), discord)];
  };
  const save = (discord: object) => settle(api.saveSettings("survival", { discord }));
  const id = "000000000000000115";
  await save({ giveRole: true, role: id });
  expect(await state()).toEqual([id, null]);
  for (const problem of ["tooHigh", "power", "gone"]) {
    hands.stepRole("survival");
    expect(await state()).toEqual([id, problem]);
    expect(await save({ status: false })).toMatchObject({ discord: { role: id } });
  }
  await save({ role: null });
  expect(await save({ role: id })).toBeInstanceOf(Error);
  expect(await state()).toEqual([null, null]);
});

test("settings from before the role read as off", () => {
  const { giveRole, role, ...old } = { ...DEFAULT_SERVER_DISCORD, guild: "9", ban: true };
  expect([giveRole, role]).toEqual([false, null]);
  expect(readServerDiscord(old)).toEqual({ ...old, giveRole: false, role: null });
  expect(readServerDiscord()).toEqual(DEFAULT_SERVER_DISCORD);
});

test("the status page tells strangers about /whitelist only while the bot takes it", async () => {
  const { api, hands, settle } = setup();
  const parts = { players: true, since: true, address: true, version: true, names: false, uptime: false, map: false, join: true, report: false };
  const join = async () => (await api.status("survival"))!.join;
  await settle(api.saveSettings("survival", { status: { public: true, parts } }));
  expect(await join()).toEqual({ discord: null, whitelist: true });
  await settle(api.saveSettings("survival", { discord: { whitelist: false } }));
  expect(await join()).toBeUndefined();
  await settle(api.saveSettings("survival", { discord: { whitelist: true }, status: { discord: "https://discord.gg/abc" } }));
  hands.showBot("offline");
  expect(await join()).toMatchObject({ whitelist: true });
  hands.showBot("refused");
  expect(await join()).toMatchObject({ whitelist: false });
  hands.showBot("none");
  expect(await join()).toEqual({ discord: "https://discord.gg/abc", whitelist: false });
});

test("the setup starts the bot with its token, and a skipped one leaves none", async () => {
  const values = { user: "owner", password: "long enough", eula: true, server: { name: "Survival", type: "Fabric" as const, version: "26.4.1", memory: 2 } };
  for (const [discordToken, state] of [["a.b.c", { state: "online" }], ["", null]] as const) {
    localStorage.clear();
    const { api, hands, settle } = setup();
    hands.saveSession(null);
    hands.setup.send("K7QM-3XWP");
    expect(await settle(api.finishSetup({ ...values, discordToken: "nonsense" }), 1000)).toBeInstanceOf(Error);
    expect(hands.servers()).toHaveLength(3);
    expect(await settle(api.finishSetup({ ...values, discordToken }), 5000)).toMatchObject({ status: "signedIn" });
    if (state) expect(await api.discord()).toMatchObject(state);
    else expect(await api.discord()).toBeNull();
    // It has the id of a server that was tied before.
    expect((await api.settings("survival")).discord.guild).toBeNull();
  }
});

test("the dev button makes the bot public and back, also when there is none yet", async () => {
  const { api, hands } = setup();
  for (const kind of ["online", "none", "refused"] as const) {
    hands.showBot(kind);
    hands.toggleBotPublic();
    expect(await api.discord()).toMatchObject({ isPublic: true, state: kind === "none" ? "online" : kind });
    hands.toggleBotPublic();
    expect((await api.discord())!.isPublic).toBe(false);
  }
});

test("without a public address nobody is told to type /whitelist, /report and bans stay", async () => {
  const { api, hands } = setup();
  const wanted = { ...DEFAULT_SERVER_DISCORD, guild: "000000000000000001", whitelist: true, report: true, ban: true };
  const says = async () => {
    const bot = await api.discord();
    return [bot!.hasAddress, takesRequests(bot, wanted), takesReports(bot, wanted), bansIn(bot, wanted)];
  };
  expect(await says()).toEqual([true, true, true, "Mossfox & Friends"]);
  hands.toggleBotAddress();
  expect(await says()).toEqual([false, false, true, "Mossfox & Friends"]);
  hands.toggleBotAddress();
  expect(await says()).toEqual([true, true, true, "Mossfox & Friends"]);
});

test("Discord servers count as the same name when people see the same", () => {
  const doubles = (...names: string[]) => [...sameNamed(names.map((name, i) => ({ id: String(i), name })))];
  expect(doubles("Moss", " moss ", "Mossy", "MOSS", "Kessel  Turm", "kessel turm", "Caf\u00e9", "Cafe\u0301")).toEqual(["0", "1", "3", "4", "5", "6", "7"]);
  // Invisible or blank: a zero width space, a word joiner, a soft hyphen, a filler, a braille blank, a place for an object.
  for (const name of ["Mo\u200bss", "Moss\u2060", "Mo\u00adss", "Moss\u3164", "Moss\u2800", "Mo\ufffcss"]) expect([name, doubles("Moss", name, "Kessel")]).toEqual([name, ["0", "1"]]);
  expect([doubles("Moss", "Kessel"), doubles()]).toEqual([[], []]);
});

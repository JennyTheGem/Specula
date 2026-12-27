import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DEFAULT_SERVER_DISCORD, inviteUrl, isBotToken } from "./discord";
import { createSample } from "./sample";
import type { ServerEvent } from "./types";

const as = (name: string) => localStorage.setItem("specula-sample-session", name === "admin" ? JSON.stringify({ name, admin: true, typedAt: Date.now() }) : name);

beforeEach(() => {
  vi.useFakeTimers();
  as("admin");
});
afterEach(() => vi.useRealTimers());

function setup() {
  const { api, hands } = createSample();
  const settle = async <T>(work: Promise<T>, ms = 500) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(ms)]))[0];
  const guilds = async () => (await api.discord())!.guilds;
  return { api, hands, settle, guilds };
}

test.each([
  ["a.b.c", true],
  ["MTk4.G-x_.abc-DEF", true],
  ["", false],
  ["a.b", false],
  ["a.b.c.d", false],
  ["a.b.c ", false],
  ["a. .c", false],
  [`${"a".repeat(200)}.b.c`, false],
])("the token %s is one: %s", (token, ok) => expect(isBotToken(token)).toBe(ok));

test("the invite asks for exactly what the page names", () => {
  const { searchParams, origin } = new URL(inviteUrl("42"));
  expect([origin, ...["client_id", "scope", "permissions"].map((key) => searchParams.get(key))]).toEqual(["https://discord.com", "42", "bot applications.commands", String(16 + 2048)]);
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

test("the first token needs no password, and only admins get near the bot or hear of it", async () => {
  const { api, hands, settle } = setup();
  await settle(api.removeDiscordToken());
  hands.expirePassword();
  expect(await settle(api.setDiscordToken("a.b.c"))).toBeUndefined();
  for (const name of ["mira", "jonas"]) {
    as(name);
    const events: string[] = [];
    const stop = api.connect(({ type }) => void events.push(type));
    for (const work of [api.discord, () => api.setDiscordToken("a.b.c"), api.removeDiscordToken] as (() => Promise<unknown>)[]) expect(await settle(work())).toMatchObject({ message: "Not allowed" });
    hands.showBot("offline");
    expect(events).not.toContain("discord");
    stop();
  }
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

test("the status page tells strangers about /whitelist only while the bot takes it", async () => {
  const { api, hands, settle } = setup();
  const parts = { players: true, since: true, address: true, version: true, names: false, uptime: false, map: false, join: true };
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
  const values = { user: "owner", password: "long enough", server: { name: "Survival", type: "Fabric" as const, version: "26.4.1", memory: 2 } };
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

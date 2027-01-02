import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { isUserName } from "../access";
import de from "../i18n/de.json";
import en from "../i18n/en.json";
import { isBotToken } from "./discord";
import { createSample } from "./sample";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import { own } from "./testOwn";
import type { ServerEvent } from "./types";

const FAKES = ["@a", "@a[gamemode=survival]", "Foo Bar\n[Server] fake", "", "ab", "x".repeat(100_000), "https://example.org/join/T0KEN", ["Mossfox"], null];
const as = (name: string) => localStorage.setItem("specula-sample-session", name);
beforeEach(() => as("mira"));
afterEach(() => vi.useRealTimers());

test("only a real player name gets banned, on the whitelist or into a request", async () => {
  const { api, hands } = createSample();
  const { servers } = hands;
  const before = JSON.stringify(servers()[0]);
  for (const fake of FAKES as string[]) {
    await expect(api.ban("survival", fake, "", 3_600_000)).rejects.toThrow("Not a player name");
    await expect(api.allow("survival", fake)).rejects.toThrow("Not a player name");
    await expect(api.requestJoin("demo", fake, "")).rejects.toThrow("Not a player name");
  }
  expect(JSON.stringify(servers()[0])).toBe(before);
  // The link was not used up by them.
  expect(await api.requestJoin("demo", "Wandervogel", "")).toBe("sent");
});

test("a Bedrock player can be banned by the name the server gave, a name that is a command never", async () => {
  const { api, hands } = createSample();
  const { servers } = hands;
  hands.change("survival", { online: [{ name: ".Steve", joinedAt: 0 }] });
  await api.ban("survival", ".Steve", "");
  const { banned, online } = servers()[0];
  expect([banned[0].player, online]).toEqual([".Steve", []]);
  await expect(api.ban("survival", ".Alex", "")).rejects.toThrow("Not a player name");
  // Someone who left while the reason was typed.
  hands.change("survival", { online: [{ name: ".Alex", joinedAt: 0 }] });
  hands.leave("survival", ".Alex", "gone");
  await api.ban("survival", ".Alex", "");
  expect(servers()[0].banned[0].player).toBe(".Alex");
  // An offline server lets such names in.
  for (const name of ["@a", "@e[type=!cow]", "Alex griefed", "..", "a\nb", ""]) {
    hands.change("survival", { online: [{ name, joinedAt: 0 }] });
    await expect(api.ban("survival", name, "")).rejects.toThrow("Not a player name");
    await expect(api.kick("survival", name, "")).rejects.toThrow("Not a player name");
  }
});

test("an operator's name from the server's file never becomes a command, only a stopped server takes it out", async () => {
  as("admin");
  const { api, hands } = createSample();
  for (const name of ["@a", "Foo\nstop", "<b>x</b>", "a b", ""]) {
    hands.change("survival", { state: "online", operators: [name] });
    const before = (await api.activity({}, undefined)).entries.length;
    await expect(api.deop("survival", name)).rejects.toThrow("Not a player name");
    expect([hands.servers()[0].operators, (await api.activity({}, undefined)).entries.length]).toEqual([[name], before]);
    hands.change("survival", { state: "offline" });
    await api.deop("survival", name);
    expect(hands.servers()[0].operators).toEqual([]);
  }
});

test("a bot token is text", () => {
  expect(isBotToken("a.b.c")).toBe(true);
  for (const fake of [["a.b.c"], null, 5, {}, `a.b.${"c".repeat(200)}`]) expect(isBotToken(fake)).toBe(false);
});

test("after signing out nothing comes in any more", async () => {
  as("admin");
  const { api } = createSample();
  const hear = vi.fn<(event: ServerEvent) => void>();
  const stop = api.connect(hear);
  await api.signOut();
  hear.mockClear();
  as("admin");
  await api.allow("survival", "Wandervogel");
  expect(hear).not.toHaveBeenCalled();
  stop();
});

test("a note is text of at most 200 characters, only line breaks stay", async () => {
  const { api, hands } = createSample();
  for (const fake of [{ evil: 1 }, ["x"], 5, null] as unknown[] as string[]) await expect(api.requestJoin("demo", "Wandervogel", fake)).rejects.toThrow("A note is text");
  expect(await api.requestJoin("demo", "Wandervogel", ` one\u0000\u0007\r\ntwo ${"x".repeat(1_000_000)}`)).toBe("sent");
  const { note } = hands.servers()[0].requests[0];
  expect(note).toMatch(/^one ?\ntwo x+$/);
  expect(note).toHaveLength(200);
});

test("a server that moves to another Discord server ends its links", async () => {
  as("admin");
  const { api, hands } = createSample();
  const { guild } = (await api.settings("survival")).discord;
  const other = (await api.discord())!.guilds.find(({ id }) => id !== guild)!.id;
  await api.saveSettings("survival", { discord: { guild, status: true } });
  expect(await api.invite("demo")).toMatchObject({ status: "open" });
  await api.saveSettings("survival", { discord: { guild: other } });
  expect(await api.requestJoin("demo", "Wandervogel", "")).toBe("expired");
  await api.saveSettings("survival", { discord: { guild } });
  expect(await api.invite("demo")).toEqual({ status: "expired" });
  expect(hands.servers()[0].requests).toHaveLength(3);
});

test("a link stops working once /whitelist is off for its server", async () => {
  as("admin");
  const { api, hands } = createSample();
  expect(await api.invite("demo")).toMatchObject({ status: "open" });
  await api.saveSettings("survival", { discord: { whitelist: false } });
  expect(await api.invite("demo")).toEqual({ status: "expired" });
  expect(await api.requestJoin("demo", "Wandervogel", "")).toBe("expired");
  expect(hands.servers()[0].requests).toHaveLength(3);
});

const SERVER = { name: "New", type: "Fabric" as const, version: "26.4.1", memory: 2 };
const BAD_SERVERS = [
  { type: "CUSTOM" },
  { type: ["Fabric"] },
  { version: "26.4.1\nOPS=me" },
  { version: "0" },
  { version: "1.16.5" },
  { version: ["26.4.1"] },
  { type: "Paper" },
  { type: "constructor" },
  { memory: "2G -Xmx9G" },
  { memory: -5 },
  { memory: 1.5 },
  { memory: 99_999 },
  { name: " " },
  { name: "x".repeat(33) },
  { name: "a\nb" },
  { name: ["New"] },
] as unknown as Partial<typeof SERVER>[];
const NOT_NAMES = [" admin", "admin ", "admin\u200b", "\u0430dmin", "admin\n", "\u200fadmin", "  ", "ab", "x".repeat(33), ["owner"], null] as string[];
/** Which of them the api took. */
const taken = async <T>(values: T[], send: (value: T) => Promise<unknown>) => {
  const answers = await Promise.allSettled(values.map(send));
  return values.filter((_, i) => answers[i].status === "fulfilled");
};

test("a new server takes only what the form offers", async () => {
  as("admin");
  const { api, hands } = createSample();
  expect(await taken(BAD_SERVERS, (bad) => api.addServer({ ...SERVER, name: `New ${BAD_SERVERS.indexOf(bad)}`, ...bad }))).toEqual([]);
  expect(hands.servers()).toHaveLength(3);
  await api.addServer({ ...SERVER, name: " New " });
  expect(hands.servers()[3].name).toBe("New");
});

test("the setup checks everything before it changes anything", async () => {
  const good = { user: "owner", password: "long enough", discordToken: "", eula: true, server: SERVER };
  const bad = [...BAD_SERVERS.map((some) => ({ server: { ...SERVER, ...some } })), ...NOT_NAMES.map((user) => ({ user })), { password: "1" }, { eula: false }, { eula: "true" as never }, { password: Array(10).fill("1") as unknown as string }];
  vi.useFakeTimers();
  const finish = async (values: typeof good) => {
    localStorage.clear();
    const { api, hands } = createSample();
    hands.setup.send(SAMPLE_SETUP_CODE);
    const done = api.finishSetup(values).then((now) => now.status, () => "refused");
    await vi.advanceTimersByTimeAsync(1000);
    return [await done, hands.servers().length];
  };
  const went = [];
  for (const some of bad) {
    const [status, servers] = await finish({ ...good, ...some });
    if (status !== "refused" || servers !== 3) went.push(some);
  }
  expect(went).toEqual([]);
  expect(await finish(good)).toEqual(["signedIn", 1]);
});

test("no account name looks like another one", async () => {
  as("admin");
  const { api } = createSample();
  await own(api).confirmPassword("long enough");
  const add = (name: string) => api.addAccount({ name, password: "long enough", admin: false, servers: {} });
  expect(await taken(NOT_NAMES, add)).toEqual([]);
  await add("Nils.b-2_x");
  expect((await api.accounts()).map(({ name }) => name)).toEqual(["owner", "mira", "jonas", "admin", "lotte", "nora", "finja", "Nils.b-2_x"]);
  // In the log these stand where a name does.
  expect([en, de].flatMap(({ activity: { schedule, server, unknown } }) => [schedule, server, unknown]).filter(isUserName)).toEqual([]);
});

test("a removed server takes its roles along, and those who had one still hear of it", async () => {
  const { api } = createSample();
  const hear = vi.fn<(event: ServerEvent) => void>();
  const stop = api.connect(hear);
  as("admin");
  await own(api).confirmPassword("long enough");
  await api.removeServer("creative");
  stop();
  expect(hear).toHaveBeenCalledWith({ type: "removed", serverId: "creative" });
  expect((await api.accounts()).map(({ servers }) => servers)).toEqual([{}, { survival: "moderator" }, { survival: "helper" }, {}, {}, { survival: "admin" }, {}]);
});

test("kick, unban and taking off the whitelist use the stored name, and do nothing without one", async () => {
  const { api, hands } = createSample();
  const [before] = hands.servers();
  for (const fake of ["@a", "Mossfox\nop evil", "Wandervogel"]) {
    await api.disallow("survival", fake);
    await api.unban("survival", fake);
    await expect(api.kick("survival", fake, "")).rejects.toMatchObject({ code: "offline" });
  }
  expect(hands.servers()[0]).toBe(before);
  // A Kelvin sign is a k in lower case.
  await api.kick("survival", "\u212aupferkessel", "");
  await api.disallow("survival", "\u212aupferkessel");
  await api.unban("survival", "XX_GRIEFER_XX");
  as("admin");
  const { entries } = await api.activity({});
  expect(entries.slice(0, 3).map((entry) => "player" in entry && entry.player)).toEqual(["xX_griefer_Xx", "Kupferkessel", "Kupferkessel"]);
});

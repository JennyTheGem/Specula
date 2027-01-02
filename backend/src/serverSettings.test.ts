import { expect, test, vi } from "vitest";
import type { BotGuild } from "../../shared/bot.ts";
import { DEFAULT_GAME, DEFAULT_RULES, LIMITS, type Game } from "../../shared/game.ts";
import { DEFAULT_JOIN_PAGE, JOIN_TEXTS, type JoinPage } from "../../shared/joinPage.ts";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { ICON_BYTES } from "../../shared/serverIcon.ts";
import { address, MAGIC, part, pngParts, testIcon } from "../../shared/testIcon.ts";
import { isObject } from "./settings.ts";
import { filledApp } from "./testAccounts.ts";

vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), totalmem: () => 15.6 * 2 ** 30, cpus: () => Array(4), availableParallelism: () => 1 }));

const AT = "/api/servers/survival/settings";
const id = (n: number) => String(n).padStart(18, "1");
const guild = (n: number): BotGuild => ({
  id: id(n),
  name: `Guild ${n}`,
  mayBan: true,
  mayGiveRoles: true,
  channels: [{ id: id(n + 1), name: "general", category: null, open: true }],
  roles: [{ id: id(n + 2), name: "Player", canGive: true, power: false }, { id: id(n + 3), name: "Moderator", canGive: true, power: true }, { id: id(n + 4), name: "Founder", canGive: false, power: false }],
});
const EVENTS = DEFAULT_SERVER_DISCORD.events;
const { texts: TEXTS } = DEFAULT_JOIN_PAGE;
const withText = (text: object, language = "en") => ({ join: { texts: { ...TEXTS, [language]: { ...TEXTS.en, ...text } } } });

/** An admin's page, a bot that is in two Discord servers, and a page for each other role. */
async function filled() {
  const all = await filledApp();
  const { parts, open } = all;
  const report = (guilds: BotGuild[]) => {
    parts.sessions.change(() => parts.bot.setToken("a.bot.token"));
    parts.bot.report({ tokenSetAt: parts.bot.seen()!.tokenSetAt, state: "online", name: "Specula", applicationId: id(9), guilds, away: [] });
  };
  report([guild(10), guild(20)]);
  const as = async (name: string) => {
    const page = open();
    await page.signIn(name);
    return page;
  };
  const page = await as("adam");
  const read = async () => (await page.call("GET", AT))[1] as Game & { join: JoinPage; discord: typeof DEFAULT_SERVER_DISCORD };
  const save = (changes: object | string) => page.call("PATCH", AT, changes) as Promise<[number, Game & { discord: object; join: object; error?: string }]>;
  const entries = () => parts.db.prepare("SELECT name, server, details FROM activity WHERE kind = 'settingsSaved' ORDER BY id").all();
  return { ...all, as, page, read, save, entries, report };
}
/** A PNG with the right parts and nothing in them, as big as an icon may be or smaller. */
const junkIcon = (size = 300) => {
  const { head, end } = pngParts();
  const around = MAGIC.length + head.length + end.length + 12;
  return address([...MAGIC, ...head, ...part("IDAT", Array<number>(size - around).fill(1)), ...end]);
};
const INVALID = [400, { error: "invalid" }];

test("a change is saved, answered whole, and everything else stays", async () => {
  const { read, save, parts } = await filled();
  const first = await read();
  expect(first).toEqual({ general: { memory: 4, cpu: null }, join: DEFAULT_JOIN_PAGE, discord: DEFAULT_SERVER_DISCORD, game: DEFAULT_GAME, rules: DEFAULT_RULES, maintenance: { operators: true, admins: true } });
  const discord = { ...DEFAULT_SERVER_DISCORD, guild: id(10), channel: id(11), role: id(12), whitelist: false, events: { ...EVENTS, backup: false } };
  const [status, saved] = await save({ discord: { guild: id(10), channel: id(11), role: id(12), whitelist: false, events: discord.events }, ...withText({ heading: "Hello" }) });
  expect([status, saved.discord]).toEqual([200, discord]);
  expect(await read()).toEqual(saved);
  expect((await save({ join: { note: "required" } }))[1]).toEqual({ ...first, discord, join: { ...DEFAULT_JOIN_PAGE, ...withText({ heading: "Hello" }).join, note: "required" } });
  expect(parts.db.prepare("SELECT server, section FROM settings ORDER BY section").raw().all()).toEqual([["survival", "discord"], ["survival", "join"]]);
});

const WRONG: [name: string, changes: object | string][] = [
  ["no object", "[]"],
  ["an unknown section", { backups: { keep: 3 } }],
  // The machine has 15 whole GB and 4 cores, of which Specula's container may use one.
  ...[1, 0, -4, 2.5, 16, 1e9, "4", null, [4], true].map((memory): [string, object] => [`the memory ${JSON.stringify(memory)}`, { general: { memory } }]),
  ...[0, -1, 1.5, 5, 1e9, "2", [2], true].map((cpu): [string, object] => [`the cpu ${JSON.stringify(cpu)}`, { general: { cpu } }]),
  ...["name", "type", "version", "address", "accent", "restartAfterCrash", "port", "constructor"].map((field): [string, object] => [`${field} in general`, { general: { memory: 3, [field]: "Paper" } }]),
  ["an unknown field", { join: { askNote: true } }],
  ["an unknown field further in", { discord: { events: { ...EVENTS, joined: true } } }],
  ["a missing field further in", { discord: { events: { started: true } } }],
  ["__proto__ as a section", '{"__proto__":{"links":false}}'],
  ["__proto__ as a field", '{"join":{"__proto__":{"links":false}}}'],
  ["constructor as a section", '{"constructor":{"links":false}}'],
  ["constructor as a field", '{"join":{"constructor":{"prototype":{}}}}'],
  ["toString as a field", '{"discord":{"toString":true}}'],
  ["a section that is nothing", { discord: null }],
  ["a section that is a list", { discord: [] }],
  ...["whitelist", "report", "ban", "giveRole", "status"].flatMap((field) => [null, 1, "true"].map((value): [string, object] => [`${field} as ${JSON.stringify(value)}`, { discord: { [field]: value } }])),
  ...["guild", "channel", "role"].flatMap((field) => [7, "", "1; DROP", true, [id(10)]].map((value): [string, object] => [`${field} as ${JSON.stringify(value)}`, { discord: { [field]: value } }])),
  ["a switch of an event as text", { discord: { events: { ...EVENTS, crashed: "yes" } } }],
  ["a Discord server the bot is not in", { discord: { guild: id(30) } }],
  ["a channel without a Discord server", { discord: { channel: id(11) } }],
  ["a channel of another Discord server", { discord: { guild: id(10), channel: id(21) } }],
  ["a role of another Discord server", { discord: { guild: id(10), role: id(22) } }],
  ["a role with power", { discord: { guild: id(10), role: id(13) } }],
  ["links as null", { join: { links: null } }],
  ...[169, 1.5, -1, "1", null].map((waitHours): [string, object] => [`a wait of ${JSON.stringify(waitHours)}`, { join: { waitHours } }]),
  ["an unknown note", { join: { note: "sometimes" } }],
  ["the old name of a note", { join: { note: false } }],
  ["an unknown form", { join: { look: { background: null, form: "left" } } }],
  ...[0, "", false, {}, { url: "https://example.org/x.png", kind: "image", name: "x.png" }].map((background): [string, object] => [`the background ${JSON.stringify(background)}`, { join: { look: { background, form: "side" } } }]),
  ...Object.entries(JOIN_TEXTS).flatMap(([key, max]) => ["en", "de"].map((language): [string, object] => [`a ${language} ${key} that is too long`, withText({ [key]: "x".repeat(max + 1) }, language)])),
  ...["game", "rules"].flatMap((section) => [null, [], "x", { pvpOn: true }, { constructor: true }, { toString: true }].map((value): [string, object] => [`${section} as ${JSON.stringify(value)}`, { [section]: value }])),
  ["a world rule among Minecraft's settings", { game: { keepInventory: true } }],
  ["PvP among the world rules", { rules: { pvp: true } }],
  // Also as it is: nobody saves these.
  ...[{ seed: "7" }, { seed: "" }, { seed: null }, { hardcore: true }, { hardcore: false }].map((game): [string, object] => [`the world's ${JSON.stringify(game)}`, { game }]),
  ...Object.entries(LIMITS).flatMap(([key, { min, max }]) => [min - 1, max + 1, min + 0.5, String(min), null, true].map((value): [string, object] => [`${key} as ${JSON.stringify(value)}`, { [key === "sleepPercent" ? "rules" : "game"]: { [key]: value } }])),
  ...[...Object.entries(DEFAULT_GAME).map(([key, value]) => ["game", key, value]), ...Object.entries(DEFAULT_RULES).map(([key, value]) => ["rules", key, value])]
    .filter(([, key, value]) => typeof value === "boolean" && key !== "hardcore")
    .flatMap(([section, key]) => [null, 1, "true"].map((value): [string, object] => [`${key} as ${JSON.stringify(value)}`, { [String(section)]: { [String(key)]: value } }])),
  ...["messageTop", "messageBottom"].flatMap((key) => ["x".repeat(60), "a\nonline-mode=false", "a\r", "\u2028", 5, null].map((value): [string, object] => [`${key} as ${JSON.stringify(value)}`, { game: { [key]: value } }])),
  ...["http://packs.example.org/a.zip", `https://packs.example.org/${"x".repeat(500)}`, "https://packs.example.org/a b", 5, null].map((value): [string, object] => ["a resource pack", { game: { resourcePack: value } }]),
  ...["difficulty", "gameMode"].flatMap((key) => ["constructor", "", 1, null].map((value): [string, object] => [`${key} as ${JSON.stringify(value)}`, { game: { [key]: value } }])),
  ...["", 5, {}, "https://example.org/x.png", testIcon().slice(0, -8), junkIcon()].map((value): [string, object] => ["an icon", { game: { icon: value } }]),
  ...["operators", "admins"].flatMap((key) => [null, 1, "true"].map((value): [string, object] => [`${key} as ${JSON.stringify(value)}`, { maintenance: { [key]: value } }])),
  ["a text that is none", withText({ heading: 5 })],
  ["only one language", { join: { texts: { en: TEXTS.en } } }],
];

test("memory and cpu are saved each alone, up to what the machine has, and told to everyone who sees the server", async () => {
  const { as, read, save, entries } = await filled();
  const live = await (await as("jonas")).listen();
  for (const general of [{ memory: 2 }, { cpu: 1 }, { memory: 15, cpu: 4 }, { cpu: null }]) {
    const [status, saved] = await save({ general });
    expect([status, saved]).toMatchObject([200, { general }]);
  }
  expect(await read()).toMatchObject({ general: { memory: 15, cpu: null }, join: DEFAULT_JOIN_PAGE });
  for (const general of [{}, { memory: 15 }, { memory: 15, cpu: null }]) expect((await save({ general }))[0]).toBe(200);
  expect(entries()).toEqual(Array(4).fill({ name: "adam", server: "survival", details: '{"tabs":["general"]}' }));
  const limits = () => live.heard().flatMap((event) => (event.type === "server" ? [[event.server.memory.limit, event.server.restartNeeded]] : []));
  await vi.waitFor(() => expect(limits()).toEqual([[4, false], [2, false], [15, false]]));
  await save({ general: { memory: 3 }, join: { note: "required" } });
  expect(entries().at(-1)).toMatchObject({ details: '{"tabs":["general","pages"]}' });
});

test("a wrong value is refused, and nothing of the same call is saved, told or logged", async () => {
  const { page, save, read, entries } = await filled();
  await save({ join: { note: "off" } });
  const before = await read();
  const live = await page.listen();
  for (const [name, changes] of WRONG) {
    expect([name, ...(await save(changes))]).toEqual([name, ...INVALID]);
    // The same beside something that is right, in both orders of the sections.
    if (typeof changes === "string" || !Object.values(changes).every(isObject)) continue;
    const wrong = changes as Record<string, object | undefined>;
    const all = { general: { memory: 3, ...wrong.general }, join: { links: false, ...wrong.join }, discord: { status: false, ...wrong.discord }, game: { pvp: false, ...wrong.game }, rules: { weather: false, ...wrong.rules } };
    expect([name, ...(await save({ ...changes, ...all }))]).toEqual([name, ...INVALID]);
  }
  expect(await read()).toEqual(before);
  expect(entries()).toHaveLength(1);
  expect(live.heard().filter(({ type }) => type === "settings" || type === "activity")).toEqual([]);
});

test("the longest texts fit however they are sent, a megabyte does not", async () => {
  const { save, read } = await filled();
  const longest = Object.fromEntries(Object.entries(JOIN_TEXTS).map(([key, max]) => [key, "\u4e16".repeat(max)]));
  const body = JSON.stringify({ join: { texts: { en: longest, de: longest } } }).replace(/\u4e16/g, "\\u4e16");
  expect((await save(body))[0]).toBe(200);
  expect((await read()).join.texts).toEqual({ en: longest, de: longest });
  // With the biggest icon beside them it is the icon that is wrong, not the size.
  const game = { icon: junkIcon(ICON_BYTES), messageTop: longest.heading.slice(0, 59), messageBottom: "\u4e16".repeat(59), resourcePack: `https://packs.example.org/${"x".repeat(474)}` };
  const both = body.replace(/}$/, `,"game":${JSON.stringify(game)},"discord":${JSON.stringify(DEFAULT_SERVER_DISCORD)}}`);
  expect(await save(both)).toEqual(INVALID);
  expect((await save(both.replace(game.icon, testIcon())))[0]).toBe(200);
  expect(await save(withText({ heading: "x".repeat(1024 * 1024) }))).toEqual([413, { error: "invalid" }]);
});

test("another Discord server sets channel and role back, and one the bot left stays without a new choice in it", async () => {
  const { save, report, parts } = await filled();
  const saved = async (discord: object) => {
    const [status, answer] = await save({ discord });
    return status === 200 ? answer.discord : answer.error;
  };
  // Too high can be moved in Discord.
  expect(await saved({ guild: id(10), channel: id(11), role: id(14) })).toMatchObject({ role: id(14) });
  expect(await saved({ guild: id(20) })).toMatchObject({ guild: id(20), channel: null, role: null });
  expect(await saved({ channel: id(21), role: id(22) })).toMatchObject({ channel: id(21), role: id(22) });
  report([guild(10)]);
  expect(await saved({ whitelist: false })).toMatchObject({ guild: id(20), channel: id(21), role: id(22), whitelist: false });
  expect(await saved({ role: id(23) })).toBe("invalid");
  parts.db.exec("DELETE FROM secrets");
  expect(parts.bot.seen()).toBeNull();
  expect(await saved({ whitelist: true })).toMatchObject({ guild: id(20), whitelist: true });
  expect(await saved({ guild: id(10) })).toBe("invalid");
  expect(await saved({ guild: null })).toMatchObject({ guild: null, channel: null, role: null });
});

test("Minecraft's settings and world rules are saved, each alone, and a saved icon can stay or go", async () => {
  const { read, save, entries, parts } = await filled();
  const game = { ...DEFAULT_GAME, maxPlayers: 8, messageTop: "  §aHello", icon: testIcon(), viewDistance: 6, gameMode: "creative", pvp: false };
  const { seed: _seed, hardcore: _hardcore, ...all } = game;
  expect(await save({ game: all, rules: { sleepPercent: 30 } })).toMatchObject([200, { game, rules: { ...DEFAULT_RULES, sleepPercent: 30 }, join: DEFAULT_JOIN_PAGE }]);
  await save({ rules: { weather: false } });
  await save({ game: { nether: false } });
  expect(await read()).toMatchObject({ game: { ...game, nether: false }, rules: { ...DEFAULT_RULES, sleepPercent: 30, weather: false } });
  expect((await save({ game: { icon: null } }))[1].game.icon).toBeNull();
  expect(entries()).toEqual([1, 2, 3, 4].map(() => ({ name: "adam", server: "survival", details: '{"tabs":["minecraft"]}' })));
  expect(JSON.stringify(parts.db.prepare("SELECT * FROM activity").all())).not.toMatch(/Hello|png/);
});

test("two at once: different fields of Minecraft both stay, of the same one the later", async () => {
  const { as, read, save } = await filled();
  const owner = await as("olivia");
  await Promise.all([save({ game: { pvp: false } }), owner.call("PATCH", AT, { game: { viewDistance: 5 } }), save({ rules: { weather: false } }), owner.call("PATCH", AT, { rules: { phantoms: false } })]);
  expect(await read()).toMatchObject({ game: { pvp: false, viewDistance: 5 }, rules: { weather: false, phantoms: false } });
  await Promise.all([save({ game: { viewDistance: 9 } }), owner.call("PATCH", AT, { game: { viewDistance: 12 } })]);
  expect((await read()).game.viewDistance).toBe(12);
});

test("who manages only this server saves them too, a moderator and a helper get neither them nor the values", async () => {
  const { as, save, fill, read, parts } = await filled();
  await fill.account("nora", { roles: { survival: "admin" } });
  const nora = await as("nora");
  expect(await nora.call("PATCH", AT, { game: { messageTop: "Only for us" }, rules: { weather: false } })).toMatchObject([200, { game: { messageTop: "Only for us" } }]);
  const before = parts.db.prepare("SELECT * FROM settings ORDER BY section").all();
  for (const name of ["mira", "jonas"]) {
    const page = await as(name);
    const live = await page.listen();
    for (const changes of [{ game: { pvp: false } }, { rules: { weather: true } }]) expect([name, ...(await page.call("PATCH", AT, changes))]).toEqual([name, 403, { error: "forbidden" }]);
    expect([name, ...(await page.call("GET", AT))]).toEqual([name, 403, { error: "forbidden" }]);
    await save({ game: { viewDistance: 6 } });
    expect(live.text()).not.toMatch(/Only for us|viewDistance|"settings"/);
  }
  expect((await read()).game.viewDistance).toBe(6);
  await save({ game: { viewDistance: 10 } });
  expect(parts.db.prepare("SELECT * FROM settings ORDER BY section").all()).toEqual(before);
});

test("everyone who sees the server hears of a new limit of players, and of nothing else in it", async () => {
  const { as, save } = await filled();
  const live = await (await as("jonas")).listen();
  const limits = () => live.heard().flatMap((event) => (event.type === "server" ? [event.server.maxPlayers] : []));
  await save({ game: { pvp: false, messageTop: "Hello" } });
  await save({ game: { maxPlayers: 7 } });
  await vi.waitFor(() => expect(limits()).toEqual([20, 7]));
});

test("two at once keep both fields, and of the same field the later one", async () => {
  const { as, read, save, entries } = await filled();
  const owner = await as("olivia");
  await Promise.all([save({ join: { note: "off" } }), owner.call("PATCH", AT, { join: { links: false } }), save({ discord: { status: false } }), owner.call("PATCH", AT, { discord: { report: false } })]);
  expect(await read()).toMatchObject({ join: { note: "off", links: false }, discord: { status: false, report: false } });
  const answers = await Promise.all([save({ join: { note: "optional" } }), owner.call("PATCH", AT, { join: { note: "required" } })]);
  expect(answers.map(([status]) => status)).toEqual([200, 200]);
  expect((await read()).join.note).toBe("required");
  expect(entries()).toHaveLength(6);
});

test("the right counts as it is when it is written", async () => {
  const { save, parts, ids, read } = await filled();
  const { change } = parts.sessions;
  vi.spyOn(parts.sessions, "change").mockImplementationOnce((work) => {
    parts.db.prepare("UPDATE accounts SET admin = 0 WHERE id = ?").run(ids.adam);
    return change(work);
  });
  expect(await save({ join: { links: false } })).toEqual([404, { error: "unknown" }]);
  parts.db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(ids.adam);
  expect((await read()).join.links).toBe(true);
});

test("a server that is not there answers like one without a role", async () => {
  const { as, save } = await filled();
  await save({ join: { links: false } });
  const bytes = async (who: string, server: string, method: "GET" | "PATCH") => {
    const { statusCode, body } = await (await as(who)).send(method, `/api/servers/${server}/settings`, method === "PATCH" ? { join: { links: false } } : undefined);
    return `${statusCode} ${body}`;
  };
  for (const method of ["GET", "PATCH"] as const) {
    const told = await Promise.all([bytes("jonas", "creative", method), ...["old", "invented", "__proto__"].flatMap((server) => [bytes("jonas", server, method), bytes("adam", server, method)])]);
    expect(new Set(told)).toEqual(new Set(['404 {"error":"unknown"}']));
  }
});

test("only admins hear of it, the team hears what its own page shows, and the log has no value", async () => {
  const { as, page, save, entries, parts } = await filled();
  const changed = vi.spyOn(parts.bot, "changed");
  const [mira, jonas] = [await as("mira"), await as("jonas")];
  const pages = { adam: await page.listen(), mira: await mira.listen(), jonas: await jonas.listen() };
  const heard = () => Object.fromEntries(Object.entries(pages).map(([name, live]) => {
    const all = live.heard();
    return [name, all.slice(all.findIndex(({ type }) => type === "ready") + 1).map((event) => (event.type === "server" ? [event.server.links, event.server.joinNote] : event.type))];
  }));
  await save({});
  await save({ join: {}, discord: {} });
  expect([heard(), entries(), changed.mock.calls.length]).toEqual([{ adam: [], mira: [], jonas: [] }, [], 0]);
  await save({ ...withText({ heading: "A secret heading" }), discord: { guild: id(10) } });
  await vi.waitFor(() => expect(heard()).toEqual({ adam: ["discord", "settings", "activity"], mira: [], jonas: [] }));
  expect(changed).toHaveBeenCalledOnce();
  await save({ join: { links: false, note: "required" } });
  await vi.waitFor(() => expect(heard()).toEqual({ adam: ["discord", "settings", "activity", "settings", [null, "required"], "activity"], mira: [[null, "required"]], jonas: [[[], null]] }));
  expect(changed).toHaveBeenCalledOnce();
  await save({ join: { note: "off" } });
  await vi.waitFor(() => expect([heard().mira, heard().jonas]).toEqual([[[null, "required"], [null, "off"]], [[[], null], [[], null]]]));
  expect(entries()).toEqual([
    { name: "adam", server: "survival", details: '{"tabs":["pages","discord"]}' },
    { name: "adam", server: "survival", details: '{"tabs":["pages"]}' },
    { name: "adam", server: "survival", details: '{"tabs":["pages"]}' },
  ]);
  expect(JSON.stringify(parts.db.prepare("SELECT * FROM activity").all())).not.toMatch(/secret|required|1111/);
});

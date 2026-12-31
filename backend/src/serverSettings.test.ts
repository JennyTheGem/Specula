import { expect, test, vi } from "vitest";
import type { BotGuild } from "../../shared/bot.ts";
import { DEFAULT_JOIN_PAGE, JOIN_TEXTS, type JoinPage } from "../../shared/joinPage.ts";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { filledApp } from "./testAccounts.ts";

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
  const read = async () => (await page.call("GET", AT))[1] as { join: JoinPage; discord: typeof DEFAULT_SERVER_DISCORD };
  const save = (changes: object | string) => page.call("PATCH", AT, changes) as Promise<[number, { discord: object; join: object; error?: string }]>;
  const entries = () => parts.db.prepare("SELECT name, server, details FROM activity WHERE kind = 'settingsSaved' ORDER BY id").all();
  return { ...all, as, page, read, save, entries, report };
}
const INVALID = [400, { error: "invalid" }];

test("a change is saved, answered whole, and everything else stays", async () => {
  const { read, save, parts } = await filled();
  const first = await read();
  expect(first).toEqual({ join: DEFAULT_JOIN_PAGE, discord: DEFAULT_SERVER_DISCORD });
  const discord = { ...DEFAULT_SERVER_DISCORD, guild: id(10), channel: id(11), role: id(12), whitelist: false, events: { ...EVENTS, backup: false } };
  const [status, saved] = await save({ discord: { guild: id(10), channel: id(11), role: id(12), whitelist: false, events: discord.events }, ...withText({ heading: "Hello" }) });
  expect([status, saved.discord]).toEqual([200, discord]);
  expect(await read()).toEqual(saved);
  expect((await save({ join: { note: "required" } }))[1]).toEqual({ discord, join: { ...DEFAULT_JOIN_PAGE, ...withText({ heading: "Hello" }).join, note: "required" } });
  expect(parts.db.prepare("SELECT server, section FROM settings ORDER BY section").raw().all()).toEqual([["survival", "discord"], ["survival", "join"]]);
});

const WRONG: [name: string, changes: object | string][] = [
  ["no object", "[]"],
  ["an unknown section", { general: { name: "New" } }],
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
  ["an unknown note", { join: { note: "sometimes" } }],
  ["the old name of a note", { join: { note: false } }],
  ["an unknown form", { join: { look: { background: null, form: "left" } } }],
  ...[0, "", false, {}, { url: "https://example.org/x.png", kind: "image", name: "x.png" }].map((background): [string, object] => [`the background ${JSON.stringify(background)}`, { join: { look: { background, form: "side" } } }]),
  ...Object.entries(JOIN_TEXTS).flatMap(([key, max]) => ["en", "de"].map((language): [string, object] => [`a ${language} ${key} that is too long`, withText({ [key]: "x".repeat(max + 1) }, language)])),
  ["a text that is none", withText({ heading: 5 })],
  ["only one language", { join: { texts: { en: TEXTS.en } } }],
];

test("a wrong value is refused, and nothing of the same call is saved, told or logged", async () => {
  const { page, save, read, entries } = await filled();
  await save({ join: { note: "off" } });
  const before = await read();
  const live = await page.listen();
  for (const [name, changes] of WRONG) {
    expect([name, ...(await save(changes))]).toEqual([name, ...INVALID]);
    // The same beside something that is right, in both orders of the sections.
    if (typeof changes === "string") continue;
    const both = { join: { links: false, ...(changes as { join?: object }).join }, discord: { status: false, ...(changes as { discord?: object }).discord } };
    if (Object.values(changes).every((fields) => fields && !Array.isArray(fields))) expect([name, ...(await save({ ...changes, ...both }))]).toEqual([name, ...INVALID]);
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

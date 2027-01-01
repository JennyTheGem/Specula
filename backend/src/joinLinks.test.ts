import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { LinkWish, MadeLink } from "../../shared/bot.ts";
import { MAX_REQUESTS } from "../../shared/joinRequests.ts";
import type { JoinRequest, Server } from "../../shared/server.ts";
import { DEFAULT_SERVER_DISCORD, type ServerDiscord } from "../../shared/serverDiscord.ts";
import { buildDoor } from "./bot/door.ts";
import { forgetServer } from "./forgetServer.ts";
import { LOGGER } from "./http/shield.ts";
import { CLEAR, LINK_LASTS } from "./joinLinks.ts";
import { filledApp } from "./testAccounts.ts";
import { BOT_SECRET } from "./testParts.ts";

/** What the database does not have yet: bans, requests and who is behind a player. */
let known: Partial<Server> = {};
vi.mock("./servers.ts", async (original) => {
  const real = await original<typeof import("./servers.ts")>();
  return { ...real, serverNow: (...args: Parameters<typeof real.serverNow>) => ({ ...real.serverNow(...args), ...known }) };
});
beforeEach(() => void (known = {}));
afterEach(() => void vi.useRealTimers());

const id = (n: number) => String(n).padStart(18, "1");
const [ONE, TWO] = [10, 20].map(id);
const PUBLIC = "https://specula.example.org";
const MOSS: LinkWish = { guild: ONE, server: "survival", discordId: id(1), discordName: "mo.ss" };
const refused = (error: string) => [409, { error }];
const INVALID = [400, { error: "invalid" }];

/** survival and creative belong to the Discord server ONE. ask is the bot at its door, made the same when it has to work, past moves the time. */
async function filled(publicUrl: string | null = PUBLIC) {
  let now = 1_800_000_000_000;
  const all = await filledApp({ config: { botSecret: BOT_SECRET, publicUrl }, clock: () => now });
  const { db } = all.parts;
  const lines: string[] = [];
  const door = buildDoor(all.parts, { logger: { ...LOGGER, stream: { write: (line: string) => void lines.push(line) } } })!;
  onTestFinished(async () => {
    await all.app.close();
    await door.close();
  });
  const tie = (server: string, value: Partial<ServerDiscord>) => db.prepare("INSERT OR REPLACE INTO settings VALUES (?, 'discord', ?)").run(server, JSON.stringify({ ...DEFAULT_SERVER_DISCORD, guild: ONE, ...value }));
  tie("survival", {});
  tie("creative", {});
  const ask = async (wish: object | string = {}, headers: object = {}) => {
    const { statusCode, body } = await door.inject({ method: "POST", url: "/link", headers: { authorization: `Bearer ${BOT_SECRET}`, "content-type": "application/json", ...headers }, payload: typeof wish === "string" ? wish : { ...MOSS, ...wish } });
    return [statusCode, JSON.parse(body)] as [number, MadeLink];
  };
  const made = async (wish: Partial<LinkWish> = {}) => {
    const [status, link] = await ask(wish);
    expect([status, link]).toEqual([200, expect.anything()]);
    return link.address.slice(`${PUBLIC}/join/`.length);
  };
  const rows = () => db.prepare<[], [string, string, Buffer]>("SELECT server, discordName, tokenHash FROM joinLinks ORDER BY rowid").raw().all();
  /** Whose links there are. */
  const whose = () => rows().map(([server, name]) => `${server} ${name}`);
  return { ...all, db, door, lines, tie, ask, made, rows, whose, past: (ms: number) => void (now += ms), now: () => now };
}
const hashOf = (token: string) => createHash("sha256").update(token).digest();

test("the bot gets an address, the server's name and the end, and only the hash of the token is stored", async () => {
  const { ask, db, rows, now, lines } = await filled();
  const [status, link] = await ask();
  const token = link.address.slice(`${PUBLIC}/join/`.length);
  expect([status, link]).toEqual([200, { address: `${PUBLIC}/join/${token}`, server: "survival", until: now() + LINK_LASTS }]);
  expect(token).toMatch(/^[\w-]{43}$/);
  expect(rows()).toEqual([["survival", "mo.ss", hashOf(token)]]);
  expect(db.prepare("SELECT guild, discordId, createdAt, until FROM joinLinks").raw().get()).toEqual([ONE, id(1), now(), now() + LINK_LASTS]);
  expect(db.serialize().includes(token)).toBe(false);
  expect(lines).toEqual([]);
});

test("an error says nothing of the token or the person, in the answer and in the log", async () => {
  const { ask, db, lines } = await filled();
  db.exec("CREATE TRIGGER full BEFORE INSERT ON joinLinks BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  expect(await ask()).toEqual([500, { error: "Something went wrong" }]);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain("the disk is full");
  expect(lines[0]).not.toMatch(new RegExp(`/join/|mo\\.ss|${id(1)}|[\\w-]{43}`));
});

const WRONG: [name: string, wish: object | string][] = [
  ["nothing", "{}"],
  ["a list", "[]"],
  ["no JSON", "{"],
  ["a field too many", { note: "hello" }],
  ...(["guild", "server", "discordId", "discordName"] as const).flatMap((field) => [undefined, null, 7, ["x"]].map((value): [string, object] => [`${field} as ${JSON.stringify(value)}`, { [field]: value }])),
  ...(["guild", "discordId"] as const).flatMap((field) => ["", "1".repeat(16), "1".repeat(21), `${id(1)}\n`, "1".repeat(17) + "x", "\u0661".repeat(18)].map((value): [string, object] => [`${field} as ${JSON.stringify(value)}`, { [field]: value }])),
  ...["", "  ", "\u200b\u200b", "\n"].map((value): [string, object] => [`the name ${JSON.stringify(value)}`, { discordName: value }]),
];

test("what is not exactly a wish is refused, and only the bot can ask", async () => {
  const { app, ask, rows } = await filled();
  for (const [name, wish] of WRONG) expect([name, await ask(wish)]).toEqual([name, INVALID]);
  expect(await ask({ discordName: "x".repeat(2000) })).toEqual([413, { error: "invalid" }]);
  expect(await ask({}, { authorization: "Bearer x" })).toEqual([401, { error: "signedOut" }]);
  expect(await ask({}, { origin: PUBLIC })).toEqual([403, { error: "forbidden" }]);
  const web = await app.inject({ method: "POST", url: "/link", headers: { host: "specula.example.org", origin: PUBLIC, "x-specula": "1", authorization: `Bearer ${BOT_SECRET}` }, payload: MOSS });
  expect(web.statusCode).toBe(404);
  expect(rows()).toEqual([]);
});

test("a name is one line and no longer than Discord has them", async () => {
  const { made, whose } = await filled();
  await made({ discordName: ` mo\nss\u202e${"x".repeat(40)}` });
  expect(whose()).toEqual([`survival mo ss${"x".repeat(27)}`]);
});

test("a server that is unknown, removed, without a Discord server or with another one is not tied", async () => {
  const { ask, tie, db, rows } = await filled();
  tie("old", {});
  const all = [{ server: "nowhere" }, { server: "old" }, { server: "__proto__" }, { server: "" }, { guild: TWO }];
  for (const wish of all) expect([wish, await ask(wish)]).toEqual([wish, refused("notTied")]);
  db.exec("DELETE FROM settings WHERE server = 'survival'");
  expect(await ask()).toEqual(refused("notTied"));
  expect(rows()).toEqual([]);
});

test("without /whitelist or a public address there is no link, and each has a code of its own", async () => {
  const { ask, tie } = await filled();
  tie("survival", { whitelist: false });
  expect(await ask()).toEqual(refused("whitelistOff"));
  // Another Discord server hears nothing of the switch.
  expect(await ask({ guild: TWO })).toEqual(refused("notTied"));
  expect(await (await filled(null)).ask()).toEqual(refused("noPublicUrl"));
});

test("while a ban lasts for the player behind a Discord name, that person gets no link and keeps the one they have", async () => {
  const { ask, made, whose } = await filled();
  await made();
  known = { banned: [{ player: "Mossfox", until: null, reason: "a secret reason" }], discordNames: [{ player: "mossfox", discord: "mo.ss" }, { player: "Wald", discord: "ben.b" }] };
  expect(await ask()).toEqual(refused("shutOut"));
  await made({ discordId: id(2), discordName: "ben.b" });
  expect(whose()).toEqual(["survival mo.ss", "survival ben.b"]);
  known = {};
  expect((await ask())[0]).toBe(200);
});

test("with 100 open requests nobody gets a link but who would replace their own", async () => {
  const { ask } = await filled();
  const open = (count: number): JoinRequest[] => Array.from({ length: count }, (_, i) => ({ id: `r${i}`, name: `Player${i}`, discord: i ? `person${i}` : null, at: 0 }));
  known = { requests: open(MAX_REQUESTS - 1) };
  expect((await ask())[0]).toBe(200);
  known = { requests: open(MAX_REQUESTS) };
  expect(await ask()).toEqual(refused("requestsFull"));
  expect((await ask({ discordName: "person7" }))[0]).toBe(200);
});

test("a new link ends the older one of the same person for the same server, and no other", async () => {
  const { made, rows, whose } = await filled();
  const first = await made();
  await made({ server: "creative" });
  await made({ discordId: id(2), discordName: "ben.b" });
  // The person is the id: the name can change.
  const second = await made({ discordName: "moss.new" });
  expect(whose()).toEqual(["creative mo.ss", "survival ben.b", "survival moss.new"]);
  const hashes = rows().map(([, , hash]) => hash.toString("hex"));
  expect([first, second].map((token) => hashes.includes(hashOf(token).toString("hex")))).toEqual([false, true]);
});

test("the links of a server end with /whitelist, with its Discord server and with itself, in the same change, and no other setting ends them", async () => {
  const { made, whose, open, tie, db, parts } = await filled(null).then(async (all) => {
    // The routes are called at localhost, links need an address.
    all.parts.config.publicUrl = PUBLIC;
    return all;
  });
  const page = open();
  await page.signIn("adam");
  parts.sessions.change(() => parts.bot.setToken("a.bot.token"));
  const guild = (of: string) => ({ id: of, name: "Guild", mayBan: true, mayGiveRoles: true, channels: [], roles: [] });
  parts.bot.report({ tokenSetAt: parts.bot.seen()!.tokenSetAt, state: "online", name: "Specula", applicationId: id(9), guilds: [ONE, TWO].map(guild), away: [] });
  const save = async (changes: object) => (await page.send("PATCH", "/api/servers/survival/settings", changes)).statusCode;
  const again = async () => {
    tie("survival", {});
    await made();
  };
  await made({ server: "creative" });
  await again();
  db.prepare("INSERT INTO joinLinks (tokenHash, server, createdAt) VALUES (zeroblob(32), 'survival', 0)").run();
  for (const changes of [{ discord: { report: false } }, { discord: { whitelist: true, guild: ONE } }, { join: { note: "off" } }]) expect(await save(changes)).toBe(200);
  expect(whose()).toEqual(["creative mo.ss", "survival mo.ss", "survival null"]);
  for (const changes of [{ whitelist: false }, { guild: TWO }, { guild: null }]) {
    await again();
    // One that is refused ends nothing.
    expect(await save({ discord: { ...changes, channel: id(5) } })).toBe(400);
    expect(whose()).toContain("survival mo.ss");
    expect([changes, await save({ discord: changes }), whose()]).toEqual([changes, 200, ["creative mo.ss", "survival null"]]);
  }
  await again();
  parts.sessions.change(() => forgetServer(db, "survival", 7));
  expect(whose()).toEqual(["creative mo.ss"]);
});

test("a link goes by itself once it is over or the clock was set back, and one without an end stays", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { made, whose, past, db } = await filled();
  await made();
  past(LINK_LASTS / 2);
  await made({ server: "creative" });
  db.prepare("INSERT INTO joinLinks (tokenHash, server, createdAt) VALUES (zeroblob(32), 'creative', 0)").run();
  past(LINK_LASTS / 2 - 1);
  vi.advanceTimersByTime(CLEAR);
  expect(whose()).toEqual(["survival mo.ss", "creative mo.ss", "creative null"]);
  past(1);
  vi.advanceTimersByTime(CLEAR);
  expect(whose()).toEqual(["creative mo.ss", "creative null"]);
  past(-3 * LINK_LASTS);
  vi.advanceTimersByTime(CLEAR);
  expect(whose()).toEqual(["creative null"]);
});

test("the database takes no half link of a person, none without an end, and no token that is no hash", async () => {
  const { db } = await filled();
  const add = (values: string) => () => db.exec(`INSERT INTO joinLinks (tokenHash, server, guild, discordId, discordName, createdAt, until) VALUES (${values})`);
  for (const values of ["randomblob(32), 'survival', 'g', 'p', NULL, 0, 1", "randomblob(32), 'survival', NULL, 'p', 'n', 0, 1", "randomblob(32), 'survival', 'g', NULL, NULL, 0, 1", "randomblob(32), 'survival', 'g', 'p', 'n', 0, NULL", "zeroblob(16), 'survival', NULL, NULL, NULL, 0, 1", "randomblob(32), 'nowhere', NULL, NULL, NULL, 0, 1"]) expect(add(values), values).toThrow(/constraint/i);
  // Links of the team have no person, so there can be many.
  for (let i = 0; i < 2; i++) add("randomblob(32), 'survival', NULL, NULL, NULL, 0, NULL")();
});

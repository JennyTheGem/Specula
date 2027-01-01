import { createHash } from "node:crypto";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import type { LinkWish, MadeLink } from "../../shared/bot.ts";
import { DEFAULT_JOIN_PAGE } from "../../shared/joinPage.ts";
import { MAX_REQUESTS } from "../../shared/joinRequests.ts";
import { DEFAULT_SERVER_DISCORD, type ServerDiscord } from "../../shared/serverDiscord.ts";
import { buildApp } from "./app.ts";
import { buildDoor } from "./bot/door.ts";
import { forgetServer } from "./forgetServer.ts";
import { LOGGER } from "./http/shield.ts";
import { CLEAR, LINK_LASTS } from "./joinLinks.ts";
import { SECTIONS } from "./settings.ts";
import { filledApp } from "./testAccounts.ts";
import { BOT_SECRET } from "./testParts.ts";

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
  /** One without an end that the team made. */
  const byTeam = (server: string, hash = "zeroblob(32)") => db.prepare(`INSERT INTO joinLinks (tokenHash, server, createdAt, id, name, note, maker) SELECT ${hash}, ?, 0, hex(randomblob(8)), '', 'off', id FROM accounts WHERE name = 'adam'`).run(server);
  const rows = () => db.prepare<[], [string, string, Buffer]>("SELECT server, discordName, tokenHash FROM joinLinks ORDER BY rowid").raw().all();
  /** Whose links there are. */
  const whose = () => rows().map(([server, name]) => `${server} ${name}`);
  /** A stranger opens the page of a link. */
  const look = async (token: string, app = all.app) => {
    const { statusCode, body, headers } = await app.inject({ url: `/api/join/${encodeURIComponent(token)}`, headers: { host: "specula.example.org" } });
    return { answer: [statusCode, JSON.parse(body)], headers };
  };
  return { ...all, db, door, lines, look, tie, ask, made, byTeam, rows, whose, past: (ms: number) => void (now += ms), now: () => now };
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
  expect(await ask({ player: "Mossfox" })).toEqual([500, { error: "Something went wrong" }]);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain("the disk is full");
  expect(lines[0]).not.toMatch(new RegExp(`${PUBLIC.replaceAll(".", "\\.")}/join/|Mossfox|mo\\.ss|${id(1)}|[\\w-]{43}`));
});

const WRONG: [name: string, wish: object | string][] = [
  ["nothing", "{}"],
  ["a list", "[]"],
  ["no JSON", "{"],
  ["a field too many", { note: "hello" }],
  ...(["guild", "server", "discordId", "discordName"] as const).flatMap((field) => [undefined, null, 7, ["x"]].map((value): [string, object] => [`${field} as ${JSON.stringify(value)}`, { [field]: value }])),
  ...(["guild", "discordId"] as const).flatMap((field) => ["", "1".repeat(16), "1".repeat(21), `${id(1)}\n`, "1".repeat(17) + "x", "\u0661".repeat(18)].map((value): [string, object] => [`${field} as ${JSON.stringify(value)}`, { [field]: value }])),
  ...["fr", "", null, "DE"].map((value): [string, object] => [`the language ${JSON.stringify(value)}`, { language: value }]),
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
  const { ask, made, whose, db } = await filled();
  await made();
  const [fox, wald, other] = [1, 2, 3].map((n) => String(n).repeat(36));
  db.prepare("INSERT INTO discordNames VALUES ('survival', ?, 'Mossfox', ?, 'mo.ss'), ('survival', ?, 'Wald', ?, 'ben.b')").run(fox, id(1), wald, id(2));
  // Under the name of today. The other one was called Wald once.
  db.prepare("INSERT INTO bans (server, uuid, name, source) VALUES ('survival', ?, 'Birke', 'Rcon'), ('survival', ?, 'Wald', 'Rcon'), ('creative', ?, 'Wald', 'Rcon')").run(fox, other, wald);
  expect(await ask()).toEqual(refused("shutOut"));
  await made({ discordId: id(2), discordName: "ben.b" });
  expect(whose()).toEqual(["survival mo.ss", "survival ben.b"]);
  // The person is the id: with a new name they are still out, and whoever has the old one now is not.
  expect(await ask({ discordName: "moss.new" })).toEqual(refused("shutOut"));
  await made({ discordId: id(3) });
  db.exec("DELETE FROM bans");
  expect((await ask())[0]).toBe(200);
});

test("someone who was declined not long ago hears how long they have to wait", async () => {
  const { ask, db, now } = await filled();
  db.prepare("INSERT INTO declines VALUES ('survival', ?, ?)").run(id(1), now() - 1000);
  expect(await ask()).toEqual([429, { error: "declined", waitFor: 3_599_000 }]);
});

test("with 100 open requests nobody gets a link but who would replace their own", async () => {
  const { ask, db } = await filled();
  const add = (i: number) => db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', 'u', ?, ?, ?, 0)").run(`Player${i}`, i ? id(200 + i) : null, i ? "mo.ss" : null);
  for (let i = 0; i < MAX_REQUESTS - 1; i++) add(i);
  expect((await ask())[0]).toBe(200);
  add(MAX_REQUESTS);
  expect(await ask()).toEqual(refused("requestsFull"));
  // The person is the id, also under another name.
  expect((await ask({ discordId: id(207), discordName: "new.name" }))[0]).toBe(200);
  expect((await ask({ server: "creative" }))[0]).toBe(200);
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
  const { made, whose, open, tie, db, parts, byTeam } = await filled(null).then(async (all) => {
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
  byTeam("survival");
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
  const { made, whose, past, byTeam } = await filled();
  await made();
  past(LINK_LASTS / 2);
  await made({ server: "creative" });
  byTeam("creative");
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
  const { db, byTeam } = await filled();
  const add = (values: string) => () => db.exec(`INSERT INTO joinLinks (tokenHash, server, guild, discordId, discordName, createdAt, until) VALUES (${values})`);
  for (const values of ["randomblob(32), 'survival', 'g', 'p', NULL, 0, 1", "randomblob(32), 'survival', NULL, 'p', 'n', 0, 1", "randomblob(32), 'survival', 'g', NULL, NULL, 0, 1", "randomblob(32), 'survival', 'g', 'p', 'n', 0, NULL", "zeroblob(16), 'survival', NULL, NULL, NULL, 0, 1", "randomblob(32), 'nowhere', NULL, NULL, NULL, 0, 1"]) expect(add(values), values).toThrow(/constraint/i);
  // Links of the team have no person, so there can be many.
  for (let i = 0; i < 2; i++) byTeam("survival", "randomblob(32)");
});

const EXPIRED = [200, { status: "expired" }];
const { links: _, waitHours: __, ...PAGE } = DEFAULT_JOIN_PAGE;

test("a link opens as often as someone looks, with what the page needs and nothing else, and is not kept anywhere", async () => {
  const { made, look, past, rows } = await filled();
  const token = await made();
  past(1000);
  for (let i = 0; i < 3; i++) {
    const { answer, headers } = await look(token);
    expect(answer).toEqual([200, { status: "open", server: "survival", accent: null, icon: null, discord: "mo.ss", player: null, direct: false, expiresIn: LINK_LASTS - 1000, page: PAGE }]);
    expect([headers["cache-control"], headers["referrer-policy"], headers["x-robots-tag"], headers["set-cookie"]]).toEqual(["no-store", "no-referrer", "noindex", undefined]);
  }
  expect(rows()).toHaveLength(1);
});

test("the name typed after /whitelist is on the page of the newest link, as often as someone looks, and uses nothing up", async () => {
  const { app, made, look, db, parts } = await filled();
  const lookup = vi.spyOn(parts.mojang, "playerCalled");
  const player = async (token: string) => ((await look(token)).answer[1] as { status: string; player?: string | null }).player;
  const first = await made({ player: "Mossfox" });
  const before = db.prepare("SELECT * FROM joinLinks").all();
  expect([await player(first), await player(first)]).toEqual(["Mossfox", "Mossfox"]);
  expect([db.prepare("SELECT * FROM joinLinks").all(), db.prepare("SELECT count(*) FROM joinRequests").pluck().get()]).toEqual([before, 0]);
  expect([lookup.mock.calls, parts.names.waitOf(`survival ${id(1)}`)]).toEqual([[], 0]);
  // What is sent is what counts.
  lookup.mockImplementation(async (name) => ({ uuid: "u", name }));
  const second = await made({ player: "Wald_16_letters_" });
  expect([await player(first), await player(second)]).toEqual([undefined, "Wald_16_letters_"]);
  const sent = await app.inject({ method: "POST", url: `/api/join/${second}`, headers: { host: "specula.example.org", origin: PUBLIC, "x-specula": "1" }, payload: { name: "Ben", note: "" } });
  expect([sent.json(), db.prepare("SELECT name FROM joinRequests").pluck().all()]).toEqual(["sent", ["Ben"]]);
  expect(await player(await made())).toBe(null);
});

test("what is no name gives a link with none, and the same answer as any name", async () => {
  const { ask, db, lines, parts } = await filled();
  const answer = async (wish: object) => {
    const [status, { address, ...rest }] = await ask(wish);
    return [status, address.length, rest];
  };
  const without = await answer({});
  for (const player of ["Moss fox", "@a", "<b>x</b>", "ab", "x".repeat(17), "x".repeat(200), "Mossfox\n", "Mößfox", "", null, 7, true, ["Mossfox"], { name: "Mossfox" }]) {
    expect([player, await answer({ player })]).toEqual([player, without]);
    expect([player, db.prepare("SELECT player FROM joinLinks").pluck().all()]).toEqual([player, [null]]);
  }
  // Banned, listed and made up.
  db.exec(`INSERT INTO bans (server, uuid, name, source) VALUES ('survival', '${"1".repeat(36)}', 'Griefer', 'Rcon'); INSERT INTO whitelist (server, uuid, name) VALUES ('survival', '${"2".repeat(36)}', 'Listed')`);
  const lookup = vi.spyOn(parts.mojang, "playerCalled");
  for (const player of ["Griefer", "Listed", "Nobody_at_all"]) expect([player, await answer({ player })]).toEqual([player, without]);
  expect([lookup.mock.calls, lines]).toEqual([[], []]);
});

test("the page has the texts, the note and the form of now, and never a file that is not there", async () => {
  const { made, look, db } = await filled();
  const token = await made();
  const texts = { en: { ...PAGE.texts.en, heading: "Hello {name}" }, de: PAGE.texts.de };
  const save = (value: object) => db.prepare("INSERT OR REPLACE INTO settings VALUES ('survival', 'join', ?)").run(JSON.stringify(value));
  save({ links: false, note: "required", texts, look: { background: { url: "/api/backgrounds/x.png", kind: "image", name: "holiday at home.png" }, form: "center" } });
  const { answer } = await look(token);
  expect(answer).toMatchObject([200, { status: "open" }]);
  expect((answer[1] as { page: object }).page).toEqual({ note: "required", texts, look: { background: null, form: "center" } });
  // As once files can be uploaded: their name on someone's computer stays here.
  const check = vi.spyOn(SECTIONS.join, "check").mockImplementation((saved) => ({ ...DEFAULT_JOIN_PAGE, ...saved }));
  onTestFinished(() => check.mockRestore());
  expect((await look(token)).answer).toMatchObject([200, { page: { look: { background: { url: "/api/backgrounds/x.png", kind: "image", name: "background.png" } } } }]);
});

test("a link that is unknown, over, replaced or ended looks the same, however it ended", async () => {
  const { made, look, past, tie, db, parts } = await filled();
  const open = async (token: string) => ((await look(token)).answer[1] as { status: string }).status;
  const [first, second] = [await made(), await made()];
  for (const token of ["x", "a".repeat(43), "a".repeat(101), "a".repeat(300), `${second}x`, second.slice(1), second.toLowerCase(), " ", "'", "%", "..%2f", first, hashOf(second).toString("base64url"), hashOf(second).toString("hex")]) expect([token, (await look(token)).answer]).toEqual([token, EXPIRED]);
  // Saved past the routes, so the row is still there. It works again when that was taken back.
  for (const value of [{ whitelist: false }, { guild: TWO }, { guild: null }]) {
    expect(await open(second)).toBe("open");
    tie("survival", value);
    expect((await look(second)).answer).toEqual(EXPIRED);
    tie("survival", {});
  }
  past(LINK_LASTS - 1);
  expect(await open(second)).toBe("open");
  past(1);
  expect((await look(second)).answer).toEqual(EXPIRED);
  past(-3 * LINK_LASTS);
  expect((await look(second)).answer).toEqual(EXPIRED);
  const third = await made();
  db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
  expect((await look(third)).answer).toEqual(EXPIRED);
  db.exec("UPDATE servers SET removedAt = NULL WHERE id = 'survival'");
  tie("survival", {});
  expect(await open(third)).toBe("open");
  parts.sessions.change(() => forgetServer(db, "survival", 7));
  expect((await look(third)).answer).toEqual(EXPIRED);
});

test("an error while a link opens says nothing of its token, in the answer and in the log", async () => {
  const { made, look, parts, db } = await filled();
  const token = await made();
  const lines: string[] = [];
  const app = buildApp(parts, { logger: { ...LOGGER, stream: { write: (line: string) => void lines.push(line) } } });
  onTestFinished(() => app.close());
  expect((await look(token, app)).answer[0]).toBe(200);
  expect(lines).toEqual([]);
  db.exec("DROP TABLE joinLinks");
  expect((await look(token, app)).answer).toEqual([500, { error: "Something went wrong" }]);
  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0]).req.route).toBe("/api/join/:token");
  expect(lines[0]).not.toContain(token);
});

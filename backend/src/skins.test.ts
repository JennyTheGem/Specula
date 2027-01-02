import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { part } from "../../shared/testIcon.ts";
import { migrate, migrations } from "./db.ts";
import { createOutside, OutsideError, type Outside } from "./outside.ts";
import { faceIn } from "./skinFace.ts";
import { GO, UNNEEDED, WEEK } from "./skins.ts";
import { filledApp } from "./testAccounts.ts";
import { testFolder } from "./testParts.ts";
import { skinFile, testSkin } from "./testSkin.ts";
import { notePlayers } from "./whoPlays.ts";

const [ONE, TWO, THREE] = ["1", "2", "3"].map((last) => `00000000-0000-4000-8000-00000000000${last}`);
const bare = (uuid: string) => uuid.replaceAll("-", "");
const SKIN = testSkin((x, y) => [x * 4, y * 4, 90, 255]);
const FACE = faceIn(SKIN)!;
const HASH = "ab".repeat(32);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NAME = "/api/session/minecraftName";

/** What Mojang says about a player, with the address of their skin. */
const profile = (uuid: string, url?: string) => JSON.stringify({ id: bare(uuid), name: "Mossfox", properties: [{ name: "textures", value: btoa(JSON.stringify({ textures: url === undefined ? {} : { SKIN: { url } } })) }] });
const ADDRESS = `http://textures.minecraft.net/texture/${HASH}`;

async function listen(answer: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(answer);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The app with its own data folder and a Mojang on this machine, behind the real function for calls to others. */
async function filled({ url = ADDRESS, skin = (response) => void response.setHeader("content-type", "image/png").end(SKIN), outside }: { url?: string; skin?: (response: ServerResponse, elsewhere: string) => void; outside?: Outside } = {}) {
  let strays = 0;
  const elsewhere = await listen((_, response) => void (strays++, response.setHeader("content-type", "image/png").end(SKIN)));
  const mojang = await listen(({ url: path }, response) => {
    if (path!.startsWith("/texture/")) return skin(response, elsewhere);
    response.setHeader("content-type", "application/json");
    if (path!.startsWith("/minecraft/profile/lookup/name/")) return void response.end(JSON.stringify({ id: bare(ONE), name: "Mossfox" }));
    const uuid = [ONE, TWO, THREE].find((one) => path === `/session/minecraft/profile/${bare(one)}`);
    response.end(uuid && profile(uuid, url.replace("ELSEWHERE", elsewhere)));
  });
  const called: string[] = [];
  const time = { now: 1_800_000_000_000 };
  const dataDir = testFolder();
  const folder = join(dataDir, "faces");
  mkdirSync(folder);
  const all = await filledApp({
    clock: () => time.now,
    config: { dataDir },
    outside: outside ?? createOutside((address, options) => (called.push(String(address)), fetch(String(address).replace(new URL(String(address)).origin, mojang), options))),
  });
  const { db, skins } = all.parts;
  onTestFinished(() => skins.close());
  const next = (uuid = ONE) => db.prepare<[string], number>("SELECT nextAt FROM skins WHERE uuid = ?").pluck().get(uuid);
  return {
    ...all,
    db,
    skins,
    called,
    time,
    folder,
    strays: () => strays,
    next,
    /** Until Mojang's answer is worked in. */
    done: (uuid = ONE) => vi.waitFor(() => expect(next(uuid)).toBeGreaterThan(time.now)),
    files: () => readdirSync(folder).sort(),
    as: async (name: string) => {
      const page = all.open();
      await page.signIn(name);
      return page;
    },
  };
}
/** What runs without waiting for anything has run after that. */
const turns = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
};
const warnings = () => vi.spyOn(process, "emitWarning").mockImplementation(() => {});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("an admin's own player gets a face by itself, and asking for one never calls Mojang", async () => {
  const { as, called, skins, done, files, folder, ids, db } = await filled();
  skins.begin();
  const page = await as("adam");
  expect((await page.send("GET", "/api/faces/Mossfox")).statusCode).toBe(404);
  expect(called).toEqual([]);
  expect(await page.call("PUT", NAME, { name: "mossfox" })).toEqual([200, true]);
  await done();
  expect(called).toEqual(["https://api.minecraftservices.com/minecraft/profile/lookup/name/mossfox", `https://sessionserver.mojang.com/session/minecraft/profile/${bare(ONE)}`, `https://textures.minecraft.net/texture/${HASH}`]);
  expect(files()).toEqual([`${ONE}.png`]);
  if (process.platform !== "win32") expect(statSync(join(folder, `${ONE}.png`)).mode & 0o777).toBe(0o600);
  const answer = await page.send("GET", "/api/faces/MOSSFOX");
  expect([answer.statusCode, answer.rawPayload]).toEqual([200, FACE]);
  expect(answer.headers).toMatchObject({ "content-type": "image/png", "cache-control": "private, max-age=60", "x-content-type-options": "nosniff", vary: "cookie", "cross-origin-resource-policy": "same-origin" });
  for (let i = 0; i < 5; i++) await page.send("GET", "/api/faces/Mossfox");
  db.prepare("UPDATE accounts SET minecraftUuid = ? WHERE id = ?").run(TWO, ids.adam);
  expect((await page.send("GET", "/api/faces/Mossfox")).statusCode).toBe(404);
  await turns();
  expect(called).toHaveLength(3);
});

test("with everything on, only hosts of the list are called", async () => {
  const { as, called, skins, done } = await filled();
  skins.begin();
  await (await as("adam")).call("PUT", NAME, { name: "Mossfox" });
  skins.seen(TWO);
  await done(ONE);
  await done(TWO);
  expect([...new Set(called.map((address) => new URL(address).origin))].sort()).toEqual(["https://api.minecraftservices.com", "https://sessionserver.mojang.com", "https://textures.minecraft.net"]);
});

test("switched off: no call, no face, and the switches still answer; on again it goes on by itself", async () => {
  const { as, called, skins, done, next } = await filled();
  const page = await as("adam");
  await page.call("PUT", NAME, { name: "Mossfox" });
  await page.call("PATCH", "/api/calls", { skins: false, versions: false });
  called.length = 0;
  skins.begin();
  skins.seen(TWO);
  skins.wake();
  await turns();
  expect([called, next(ONE), next(TWO)]).toEqual([[], 0, 0]);
  expect((await page.send("GET", "/api/faces/Mossfox")).statusCode).toBe(404);
  expect(await page.call("GET", "/api/calls")).toEqual([200, { skins: false, versions: false }]);
  await page.call("PATCH", "/api/calls", { skins: true });
  await done(ONE);
  expect((await page.send("GET", "/api/faces/Mossfox")).statusCode).toBe(200);
  // The one that is there is not shown either.
  await page.call("PATCH", "/api/calls", { skins: false });
  expect((await page.send("GET", "/api/faces/Mossfox")).statusCode).toBe(404);
});

test("switched off between Mojang's two answers: the second is not asked for, and nothing is kept", async () => {
  let off = () => {};
  const asked: string[] = [];
  const { parts, skins, files, next } = await filled({ outside: async (address) => (asked.push(address), off(), Buffer.from(profile(ONE, ADDRESS))) });
  off = () => void parts.db.prepare("INSERT INTO callsOff VALUES ('skins')").run();
  skins.begin();
  skins.seen(ONE);
  await turns();
  expect([asked.length, files(), next()]).toEqual([1, [], 0]);
});

/** A good skin with a part that means nothing, so long in all. */
const filledUp = (size: number) => Buffer.concat([SKIN.subarray(0, -12), Buffer.from(part("tEXt", Array(size - SKIN.length - 12).fill(65))), SKIN.subarray(-12)]);
const png = (file: Buffer) => (response: ServerResponse) => void response.setHeader("content-type", "image/png").end(file);
test.each<[string, Parameters<typeof filled>[0], textures: number]>([
  ["another host", { url: `https://example.org/texture/${HASH}` }, 0],
  ["this machine", { url: `ELSEWHERE/texture/${HASH}` }, 0],
  ["a host that only starts like it", { url: `https://textures.minecraft.net.example.org/texture/${HASH}` }, 0],
  ["a name in front", { url: `https://textures.minecraft.net@example.org/texture/${HASH}` }, 0],
  ["a way up", { url: `https://textures.minecraft.net/texture/../${HASH}` }, 0],
  ["something behind the id", { url: `${ADDRESS}?to=https://example.org` }, 0],
  ["a file on the disk", { url: "file:///etc/hosts" }, 0],
  ["a redirect to this machine", { skin: (response, elsewhere) => void response.writeHead(302, { location: `${elsewhere}/x` }).end() }, 1],
  ["5 MB", { skin: png(Buffer.alloc(5 * 1024 * 1024)) }, 1],
  ["one byte more than 64 KB", { skin: png(filledUp(64 * 1024 + 1)) }, 1],
  ["a PNG that says 30000 by 30000", { skin: png(skinFile(30_000, 30_000, deflateSync(Buffer.alloc(257 * 64)))) }, 1],
  ["a PNG that unpacks to 30 MB", { skin: png(skinFile(64, 64, deflateSync(Buffer.alloc(30 * 1024 * 1024)))) }, 1],
  ["a page", { skin: (response) => void response.setHeader("content-type", "text/html").end("<script>1</script>") }, 1],
])("Mojang answers with %s: no face, and nobody else is called", async (_, how, textures) => {
  const { as, called, skins, strays, done, files } = await filled(how);
  const page = await as("adam");
  await page.call("PUT", NAME, { name: "Mossfox" });
  called.length = 0;
  skins.begin();
  await done();
  expect([files(), strays(), (await page.send("GET", "/api/faces/Mossfox")).statusCode]).toEqual([[], 0, 404]);
  expect(called).toEqual([`https://sessionserver.mojang.com/session/minecraft/profile/${bare(ONE)}`, `https://textures.minecraft.net/texture/${HASH}`].slice(0, 1 + textures));
});

test.each<[string, object]>([
  ["a list as long as it likes instead of a text", { id: bare(ONE), properties: [{ name: "textures", value: { length: 20_000_000 } }] }],
  ["someone else's skin", JSON.parse(profile(TWO, ADDRESS))],
])("Mojang answers with %s: no face, no second call, and no memory for it", async (_, answer) => {
  const asked: string[] = [];
  const body = Buffer.from(JSON.stringify(answer));
  const { skins, done, files } = await filled({ outside: async (address) => (asked.push(address), body) });
  const from = vi.spyOn(Buffer, "from");
  skins.begin();
  skins.seen(ONE);
  await done();
  expect([asked.length, files(), from.mock.calls.filter(([value]) => "length" in Object(value) && typeof value !== "string")]).toEqual([1, [], []]);
});

test("a skin of exactly 64 KB is taken", async () => {
  const { skins, done } = await filled({ skin: png(filledUp(64 * 1024)) });
  skins.begin();
  skins.seen(ONE);
  await done();
  expect(skins.face(ONE)).toEqual(FACE);
});

test("names that were saved before there were faces get theirs too", () => {
  const db = new Database(":memory:");
  const at = migrations.findIndex((sql) => sql.includes("CREATE TABLE skins"));
  migrate(db, migrations.slice(0, at));
  db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt, minecraftName, minecraftUuid) VALUES ('a', 'adam', 'h', 1, 1, 0, 'Mossfox', ?), ('b', 'olivia', 'h', 1, 1, 0, NULL, NULL)").run(ONE);
  migrate(db, migrations);
  expect(db.prepare("SELECT uuid, nextAt FROM skins").raw().all()).toEqual([[ONE, 0]]);
  db.close();
});

test("only an id of Mojang's own reaches the disk or an address", async () => {
  const { called, skins, files, db } = await filled();
  skins.begin();
  for (const wrong of [`../${ONE}`, `${ONE}/../x`, "../../specula", ONE.toUpperCase().replace("0000-4", "000A-4"), `${ONE}\n`, bare(ONE), "00000000-0000-3000-8000-000000000001", "", "__proto__"]) {
    skins.seen(wrong);
    expect([wrong, skins.face(wrong)]).toEqual([wrong, null]);
  }
  await turns();
  expect([called, files(), db.prepare("SELECT count(*) FROM skins").pluck().get()]).toEqual([[], [], 0]);
});

test("a row that is no such id goes, before it is an address or the name of a file", async () => {
  const { called, skins, db, folder, done, time } = await filled();
  const outside = join(folder, "..", `${"v".repeat(33)}.png`);
  writeFileSync(outside, "not ours");
  db.prepare("INSERT INTO skins (uuid, neededAt) VALUES (?, ?)").run(`../${"v".repeat(33)}`, time.now);
  skins.begin();
  skins.seen(ONE);
  await done();
  expect([existsSync(outside), called.length, db.prepare("SELECT uuid FROM skins").pluck().all()]).toEqual([true, 2, [ONE]]);
});

test("a row that cannot be read as text goes too, and the next one has its turn", async () => {
  const { called, skins, db, done, time } = await filled();
  // What a broken disk can leave. It is not found again by what was read.
  db.exec(`INSERT INTO skins (uuid, neededAt) VALUES (CAST(x'${"ff".repeat(36)}' AS TEXT), ${time.now})`);
  const { now } = time;
  let looks = 0;
  // A loop without an end fails here.
  const looked = () => {
    if (++looks > 1000) throw new Error("It never ends");
    return now;
  };
  Object.defineProperty(time, "now", { get: looked });
  skins.begin();
  skins.seen(ONE);
  await done();
  expect([called.length, db.prepare("SELECT uuid FROM skins").pluck().all()]).toEqual([2, [ONE]]);
});

test("whoever may not see a player gets the same answer as for a name nobody has", async () => {
  const all = await filled();
  const { as, open, fill, skins, done, db, ids } = all;
  skins.begin();
  await (await as("adam")).call("PUT", NAME, { name: "Mossfox" });
  await done();
  await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  expect((await (await as("olivia")).send("GET", "/api/faces/Mossfox")).statusCode).toBe(200);
  const olivia = await as("olivia");
  db.prepare("UPDATE accounts SET ownPassword = 0 WHERE id = ?").run(ids.olivia);
  const seen = async (page: typeof olivia, name: string) => {
    const { statusCode, body, headers: { date: _, ...headers } } = await page.send("GET", `/api/faces/${name}`);
    return { statusCode, body, headers };
  };
  for (const page of [open(), await as("nora"), await as("mira"), await as("jonas"), olivia]) {
    const invented = await seen(page, "Nobody_12");
    expect([invented.statusCode, invented.body, invented.headers["cache-control"]]).toEqual([404, '{"error":"unknown"}', "no-store"]);
    for (const name of ["Mossfox", ONE, "..%2F..%2Fspecula", "%00", "@a", "a".repeat(500)]) expect([name, await seen(page, name)]).toEqual([name, invented]);
  }
});

test.each([["whitelist", "", 200], ["bans", ", 'Rcon'", 200], ["operators", "", 404]])("a player in %s has a face for those with the right for it there, and only for them", async (table, source, moderator) => {
  const { as, skins, db, fill, done } = await filled();
  db.prepare(`INSERT INTO ${table} (server, uuid, name${source && ", source"}) VALUES ('survival', ?, 'Mossfox'${source}), ('creative', ?, 'TinkerTom'${source})`).run(ONE, TWO);
  for (const uuid of [ONE, TWO, THREE]) skins.seen(uuid);
  skins.begin();
  for (const uuid of [ONE, TWO, THREE]) await done(uuid);
  await fill.account("nora", { roles: { survival: "helper", creative: "admin" } });
  const seen = async (name: string) => {
    const page = await as(name);
    return Promise.all(["MOSSFOX", "TinkerTom"].map(async (player) => (await page.send("GET", `/api/faces/${player}`)).statusCode));
  };
  expect([await seen("adam"), await seen("mira"), await seen("jonas"), await seen("nora")]).toEqual([[200, 200], [moderator, 404], [404, 404], [404, 200]]);
  db.exec("UPDATE accounts SET ownPassword = 0 WHERE name = 'mira'");
  expect(await seen("mira")).toEqual([404, 404]);
});

/** The app with players who came online, as the server says it. */
async function withPlayers() {
  const all = await filled();
  const { parts, db, skins, time, fill, open, as } = all;
  const plays = (players: Record<string, string>, server = "survival") =>
    parts.sessions.change(() => notePlayers(db, server, Object.entries(players).map(([uuid, name]) => ({ uuid, name })), time.now, skins.seen));
  const stateIs = (state: string, server = "survival") => db.prepare("UPDATE servers SET state = ? WHERE id = ?").run(state, server);
  for (const server of ["survival", "creative"]) stateIs("online", server);
  await fill.account("nina", { roles: { creative: "admin" } });
  const pages = { adam: await as("adam"), mira: await as("mira"), jonas: await as("jonas"), nina: await as("nina"), stranger: open() };
  const face = async (who: keyof typeof pages, name = "Mossfox") => (await pages[who].send("GET", `/api/faces/${name}`)).statusCode;
  const everyone = () => Promise.all((["adam", "mira", "jonas", "nina", "stranger"] as const).map((who) => face(who)));
  skins.begin();
  return { ...all, plays, stateIs, face, everyone };
}

test("who plays has a face for everyone who sees that server, and only while the page shows them", async () => {
  const { plays, stateIs, face, everyone, done, called, skins, db } = await withPlayers();
  plays({ [ONE]: "Mossfox" });
  await done();
  expect([await everyone(), await face("jonas", "MOSSFOX"), await face("jonas", "Mossfo"), await face("jonas", ONE)]).toEqual([[200, 200, 200, 404, 404], 200, 404, 404]);
  for (const [state, status] of [["stopping", 200], ["starting", 404], ["offline", 404], ["crashed", 404], ["online", 200]] as const) {
    stateIs(state);
    expect([state, await face("jonas")]).toEqual([state, status]);
  }
  plays({});
  expect(await everyone()).toEqual([404, 404, 404, 404, 404]);
  // Back again: the face is still there, and Mojang is not asked a second time.
  plays({ [ONE]: "Mossfox" });
  await turns();
  expect([await face("jonas"), called.length]).toEqual([200, 2]);
  db.exec("UPDATE accounts SET ownPassword = 0 WHERE name = 'jonas'");
  expect(await face("jonas")).toBe(404);
  expect(skins.face(ONE)).toEqual(FACE);
});

test("the list of a server someone may not see is not even read for them", async () => {
  const { plays, face, done, db } = await withPlayers();
  plays({ [ONE]: "Mossfox" });
  await done();
  // Whoever reads it fails.
  db.prepare("UPDATE servers SET online = ? WHERE id = 'creative'").run('"name":"mossfox"');
  expect([await face("jonas"), await face("adam")]).toEqual([200, 500]);
});

test("with one name for two players nobody gets the face of the other", async () => {
  const { plays, face, done, db, skins } = await withPlayers();
  skins.seen(TWO);
  plays({ [ONE]: "Mossfox" });
  await done(ONE);
  await done(TWO);
  // Who was accepted under the name is someone else. A helper sees only who plays.
  db.prepare("INSERT INTO whitelist VALUES ('survival', ?, 'mossfox')").run(TWO);
  expect([await face("adam"), await face("mira"), await face("jonas")]).toEqual([404, 404, 200]);
  db.prepare("UPDATE whitelist SET uuid = ?").run(ONE);
  expect([await face("adam"), await face("mira"), await face("jonas")]).toEqual([200, 200, 200]);
  db.prepare("UPDATE accounts SET minecraftName = 'Mossfox', minecraftUuid = ? WHERE name = 'olivia'").run(TWO);
  expect([await face("adam"), await face("mira")]).toEqual([404, 200]);
  db.exec("UPDATE accounts SET minecraftName = NULL, minecraftUuid = NULL");
  // On another server, for those who see both.
  plays({ [TWO]: "Mossfox" }, "creative");
  expect([await face("adam"), await face("jonas"), await face("nina")]).toEqual([404, 200, 200]);
  plays({}, "creative");
  plays({ [ONE]: "Mossfox", [TWO]: "MossFox" });
  expect([await face("adam"), await face("jonas")]).toEqual([404, 404]);
});

test("who is taken off the whitelist keeps the face while that server knows them, and with skins off nobody who comes online is asked for", async () => {
  const { plays, face, done, db, skins, called, next } = await withPlayers();
  plays({ [ONE]: "Mossfox" });
  skins.seen(TWO);
  await done(ONE);
  await done(TWO);
  for (const uuid of [ONE, TWO]) skins.left(uuid);
  expect([next(ONE) !== undefined, next(TWO), await face("jonas")]).toEqual([true, undefined, 200]);
  db.exec("DELETE FROM seenPlayers");
  skins.left(ONE);
  expect(next(ONE)).toBe(undefined);
  db.exec("INSERT INTO callsOff VALUES ('skins')");
  called.length = 0;
  plays({ [ONE]: "Mossfox", [THREE]: "TinkerTom" });
  await turns();
  expect([called, next(THREE), await face("jonas")]).toEqual([[], 0, 404]);
});

test("for a stranger neither the database nor the disk is asked about the name", async () => {
  const { open, parts } = await filled();
  const face = vi.spyOn(parts.skins, "face");
  const prepare = vi.spyOn(parts.db, "prepare");
  await open().send("GET", "/api/faces/Mossfox");
  expect([face.mock.calls, prepare.mock.calls.filter(([sql]) => sql.includes("minecraftUuid"))]).toEqual([[], []]);
});

test("a skin is asked for again after a week, and one that is gone at Mojang goes here too", async () => {
  let body: Buffer | null = SKIN;
  const { skins, time, called, next, done, folder } = await filled({ skin: (response) => void (body ? response.setHeader("content-type", "image/png").end(body) : response.writeHead(404).end()) });
  skins.begin();
  skins.seen(ONE);
  await done();
  expect([called.length, next()]).toEqual([2, time.now + WEEK]);
  time.now += WEEK - 1;
  skins.seen(ONE);
  await turns();
  expect(called).toHaveLength(2);
  time.now += 1;
  const other = testSkin(() => [9, 9, 9, 255]);
  body = other;
  skins.wake();
  await done();
  expect(readFileSync(join(folder, `${ONE}.png`))).toEqual(faceIn(other));
  time.now += WEEK;
  body = null;
  skins.wake();
  await done();
  expect([called.length, skins.face(ONE)]).toEqual([6, null]);
  // The clock was wrong and is set back.
  time.now -= 20 * DAY;
  body = SKIN;
  skins.wake();
  await vi.waitFor(() => expect(next()).toBe(time.now + WEEK));
  expect(skins.face(ONE)).toEqual(FACE);
});

/** Timers of the test, and a Mojang without a network that answers as told. */
async function timed() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const mojang = { problem: null as null | OutsideError["problem"], takes: 0, open: 0, most: 0, asked: [] as string[] };
  const all = await filled({
    outside: async (address) => {
      mojang.asked.push(address);
      mojang.most = Math.max(mojang.most, ++mojang.open);
      await new Promise((done) => (mojang.takes ? setTimeout(done, mojang.takes) : setImmediate(done)));
      mojang.open--;
      if (mojang.problem) throw new OutsideError(mojang.problem);
      const uuid = [ONE, TWO, THREE].find((one) => address.endsWith(bare(one)));
      return uuid ? Buffer.from(profile(uuid, ADDRESS)) : SKIN;
    },
  });
  // A day of timers is enough, more only takes long.
  return { ...all, mojang, pass: async (ms: number) => ((all.time.now += ms), vi.advanceTimersByTime(Math.min(ms, DAY)), turns()) };
}

test("one fetch at a time, however many wait", async () => {
  const { skins, mojang, files } = await timed();
  skins.begin();
  for (const uuid of [ONE, TWO, THREE, ONE]) skins.seen(uuid);
  skins.wake();
  await turns();
  await turns();
  expect([mojang.most, mojang.asked.length, files().length]).toEqual([1, 6, 3]);
});

test("1000 who come online at once are one look for what is due, and after an undone change the next one is fetched", async () => {
  const { plays, parts, db, skins, time, done } = await withPlayers();
  const many = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`00000000-0000-4000-8000-${String(i + 10).padStart(12, "0")}`, `Player${i}`]));
  const add = db.prepare("INSERT INTO skins (uuid, neededAt, nextAt) VALUES (?, ?, ?)");
  for (const uuid of Object.keys(many)) add.run(uuid, time.now, time.now + DAY);
  const get = vi.spyOn(Object.getPrototypeOf(add), "get");
  plays(many);
  expect(get.mock.contexts.filter((one) => (one as typeof add).source.includes("WHERE nextAt <="))).toHaveLength(1);
  get.mockRestore();
  expect(() => parts.sessions.change(() => (skins.seen(ONE), expect.fail("undone")))).toThrow("undone");
  // One server keeps only 1000 new ones a day.
  plays({ [TWO]: "Mossfox" }, "creative");
  await done(TWO);
});

test("a long list goes to Mojang in parts", async () => {
  const { skins, mojang, pass } = await timed();
  skins.begin();
  for (let i = 0; i < GO.skins + 5; i++) skins.seen(`${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`);
  for (let i = 0; i < 20; i++) await turns();
  const first = mojang.asked.length;
  await pass(GO.rest - 1);
  expect([first, mojang.asked.length]).toEqual([GO.skins, GO.skins]);
  await pass(1);
  await turns();
  expect(mojang.asked.length).toBe(GO.skins + 5);
});

test("after a 429 a minute without any call, also when someone joins meanwhile", async () => {
  const { skins, mojang, pass, files } = await timed();
  mojang.problem = "tooMany";
  skins.begin();
  skins.seen(ONE);
  await turns();
  mojang.problem = null;
  skins.seen(TWO);
  await pass(59_999);
  expect([mojang.asked.length, files()]).toEqual([1, []]);
  await pass(1);
  expect([mojang.asked.length, files().length]).toEqual([5, 2]);
});

test("while Mojang is away the face from before stays, and it is tried once an hour", async () => {
  const { skins, mojang, pass, time, next } = await timed();
  skins.begin();
  skins.seen(ONE);
  await turns();
  mojang.problem = "unreachable";
  await pass(WEEK);
  const before = mojang.asked.length;
  expect([skins.face(ONE), next()]).toEqual([FACE, time.now + HOUR]);
  await pass(HOUR);
  expect(mojang.asked.length).toBe(before + 1);
  mojang.problem = null;
  await pass(HOUR);
  expect(next()).toBe(time.now + WEEK);
  // That is an answer, and no skin.
  mojang.problem = "tooBig";
  await pass(WEEK);
  expect([skins.face(ONE), next()]).toEqual([null, time.now + WEEK]);
});

test("it is tried once an hour, also when each answer takes a while", async () => {
  const { skins, mojang, pass } = await timed();
  Object.assign(mojang, { problem: "tooLate", takes: 10_000 });
  skins.begin();
  skins.seen(ONE);
  for (let minute = 0; minute < 300; minute++) await pass(60_000);
  expect(mojang.asked).toHaveLength(5);
});

test("a skin nobody needed for 90 days goes, one that is shown or belongs to an account stays", async () => {
  const { skins, pass, files, ids, db, folder } = await timed();
  db.prepare("UPDATE accounts SET minecraftName = 'Mossfox', minecraftUuid = ? WHERE id = ?").run(ONE, ids.adam);
  skins.begin();
  for (const uuid of [ONE, TWO, THREE]) skins.seen(uuid);
  await turns();
  await turns();
  writeFileSync(join(folder, `${TWO}.png.new`), "half");
  writeFileSync(join(folder, "notes.txt"), "not ours");
  await pass(HOUR);
  expect(files()).toEqual([`${ONE}.png`, `${TWO}.png`, `${THREE}.png`, "notes.txt"]);
  await pass(UNNEEDED - DAY);
  expect(skins.face(THREE)).toEqual(FACE);
  await pass(DAY);
  expect(files()).toEqual([`${ONE}.png`, `${THREE}.png`, "notes.txt"]);
  expect(db.prepare("SELECT uuid FROM skins ORDER BY uuid").pluck().all()).toEqual([ONE, THREE]);
});

test.each(["whitelist (server, uuid, name) VALUES ('survival', ?, 'TinkerTom')", "bans (server, uuid, name, source) VALUES ('survival', ?, 'TinkerTom', 'Rcon')", "operators (server, uuid, name) VALUES ('survival', ?, 'TinkerTom')"])("who is on a whitelist, banned or an operator keeps the skin, however long nobody looks: %s", async (row) => {
  const { skins, pass, files, db } = await timed();
  db.prepare(`INSERT INTO ${row}`).run(TWO);
  skins.begin();
  for (const uuid of [ONE, TWO]) skins.seen(uuid);
  await turns();
  await turns();
  await pass(UNNEEDED + DAY);
  expect(files()).toEqual([`${TWO}.png`]);
});

test("a disk that takes nothing ends nothing: the old face stays, Mojang is left alone for an hour, then it works again", async () => {
  const warned = warnings();
  const { skins, mojang, pass, folder, files } = await timed();
  skins.begin();
  rmSync(folder, { recursive: true });
  skins.seen(ONE);
  await turns();
  skins.seen(TWO);
  await turns();
  expect([mojang.asked.length, existsSync(folder), skins.face(ONE)]).toEqual([2, false, null]);
  expect(warned).toHaveBeenCalled();
  mkdirSync(folder);
  await pass(HOUR);
  await turns();
  expect(files()).toEqual([`${ONE}.png`, `${TWO}.png`]);
});

test("a new face that cannot be written whole leaves the old one as it is", async () => {
  const warned = warnings();
  const { skins, pass, folder, next, time } = await timed();
  skins.begin();
  skins.seen(ONE);
  await turns();
  const file = join(folder, `${ONE}.png`);
  writeFileSync(file, "the old one");
  mkdirSync(`${file}.new`);
  await pass(WEEK);
  expect(String(readFileSync(file))).toBe("the old one");
  expect(warned).toHaveBeenCalled();
  rmSync(`${file}.new`, { recursive: true });
  await pass(HOUR);
  expect([readFileSync(file), next()]).toEqual([FACE, time.now + WEEK]);
});

test("a database that takes nothing ends nothing, and the face is still shown", async () => {
  const warned = warnings();
  const { skins, db, pass, mojang } = await timed();
  skins.begin();
  skins.seen(ONE);
  await turns();
  const before = mojang.asked.length;
  db.pragma("query_only = ON");
  await pass(2 * DAY);
  expect(skins.face(ONE)).toEqual(FACE);
  skins.seen(TWO);
  await pass(WEEK);
  expect(skins.face(ONE)).toEqual(FACE);
  expect(warned).toHaveBeenCalled();
  // One try, then an hour of rest.
  expect(mojang.asked.length - before).toBeLessThanOrEqual(4);
  db.pragma("query_only = OFF");
});

test("someone forgotten while Mojang answers leaves no file, and after the end nothing is written", async () => {
  const { skins, db, files, next } = await timed();
  skins.begin();
  skins.seen(ONE);
  db.exec("DELETE FROM skins");
  await turns();
  skins.seen(TWO);
  skins.close();
  await turns();
  expect([files(), next(TWO)]).toEqual([[], 0]);
});

test("a name that could not be saved leaves no player behind", async () => {
  const { as, parts, db } = await filled();
  parts.db.exec("CREATE TRIGGER full BEFORE INSERT ON activity WHEN NEW.kind = 'minecraftNameSet' BEGIN SELECT RAISE(ABORT, 'full'); END");
  expect((await (await as("adam")).call("PUT", NAME, { name: "Mossfox" }))[0]).toBe(500);
  expect(db.prepare("SELECT count(*) FROM skins").pluck().get()).toBe(0);
});

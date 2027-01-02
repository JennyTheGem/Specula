import { mkdirSync, rmSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { LinkPlan } from "../../shared/joinLinks.ts";
import { DEFAULT_JOIN_PAGE } from "../../shared/joinPage.ts";
import { MAX_REQUESTS } from "../../shared/joinRequests.ts";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { buildApp } from "./app.ts";
import { ADDRESS_NAMES } from "./auth/limits.ts";
import { messagesNow } from "./bot/messages.ts";
import { forgetServer } from "./forgetServer.ts";
import { LISTS } from "./gameLists.ts";
import { Refusal } from "./http/errors.ts";
import { browser, putOnList } from "./testAccounts.ts";
import { filled as withGame, FOX, fox, LENA, lena, QUICK, TOM, tom } from "./testGame.ts";
import { testParts } from "./testParts.ts";

/** What someone else does right before each of the next writes of a whitelist. */
const meanwhile = vi.hoisted(() => [] as (() => void)[]);
vi.mock(import("./playerLists.ts"), async (original) => {
  const real = await original();
  return { ...real, writeWhitelist: async (...given) => (meanwhile.shift()?.(), real.writeWhitelist(...given)) };
});
beforeEach(() => void (meanwhile.length = 0));
afterEach(() => void vi.useRealTimers());

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const USUAL: LinkPlan = { name: "", lasts: 7 * DAY, uses: 1, direct: true, note: "off" };
const FOREVER = { lasts: null, uses: null };
const LINKS = "/api/servers/survival/links";
const SENT = { answer: expect.stringMatching(/^[\w-]{43}$/) };
const PATIENT = { lists: { ...QUICK.lists, most: 4000, waits: 15_000 } };

async function filled(given: Parameters<typeof withGame>[0] = {}) {
  const all = await withGame(given);
  const { app, db, game, ids, parts } = all;
  const [adam, mira] = [await all.as("adam"), await all.as("mira")];
  let places = 0;
  const place = () => `198.18.${++places >> 8}.${places & 255}`;
  const stranger = async (method: "GET" | "POST", url: string, payload?: object, from = place()) => {
    const { statusCode, body } = await app.inject({ method, url, remoteAddress: from, headers: { host: "localhost:8080", origin: "http://localhost:8080", "x-specula": "1" }, payload });
    return [statusCode, JSON.parse(body)] as [number, never];
  };
  const answer = async (token: string) => (await stranger("GET", `/api/join/answer/${token}`))[1];
  return {
    ...all, adam, mira, stranger, answer, place,
    make: async (plan: Partial<LinkPlan> = {}, by = adam, server = "survival") => {
      const [status, made] = (await by.call("POST", `/api/servers/${server}/links`, { ...USUAL, ...plan })) as [number, { id: string; address: string }];
      expect([status, made]).toEqual([200, { id: expect.any(String), address: expect.any(String) }]);
      return { id: made.id, token: made.address.split("/join/")[1] };
    },
    /** The team bans someone, for ever or for an hour. */
    ban: (name: string, lasts: number | null = null) => adam.call("PUT", `/api/servers/survival/bans/${name}`, { reason: "a secret reason", lasts, inDiscord: null }),
    /** Nobody is banned any more, in the game neither. */
    free: () => (db.exec("DELETE FROM bans"), rmSync(all.pathOf("survival", "banned-players.json"), { force: true })),
    look: async (token: string) => (await stranger("GET", `/api/join/${token}`))[1] as object,
    /** What the page gets, or the status and the code of an error. */
    ask: async (token: string, name = "Mossfox", from?: string, note = ""): Promise<unknown> => {
      const [status, said] = (await stranger("POST", `/api/join/${token}`, { name, note }, from)) as [number, unknown];
      return status === 200 ? said : [status, said];
    },
    /** People Mojang knows. */
    crowd: (count: number) =>
      Array.from({ length: count }, (_, i) => {
        const one = { name: `Vogel_${i}`, uuid: `${String(i).padStart(8, "0")}-1111-4000-8000-000000000000` };
        all.players.set(one.name.toLowerCase(), one);
        return one.name;
      }),
    links: () => db.prepare("SELECT id, used FROM joinLinks ORDER BY rowid").raw().all(),
    used: () => db.prepare("SELECT used FROM joinLinks ORDER BY rowid").pluck().all(),
    answers: () => db.prepare("SELECT name, accepted FROM joinAnswers ORDER BY rowid").raw().all(),
    asks: () => db.prepare("SELECT name FROM joinRequests ORDER BY id").pluck().all(),
    request: ({ uuid, name }: typeof fox, discord: string | null = null, server = "survival") => Number(db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES (?, ?, ?, ?, ?, ?)").run(server, uuid, name, discord, discord && `person${discord}`, parts.clock()).lastInsertRowid),
    log: () => db.prepare("SELECT kind, name, server, details FROM activity WHERE kind IN ('joinedByLink', 'listed', 'accepted') ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")),
    /** Discord belongs to survival, with /whitelist on. */
    tie: () => db.prepare("INSERT OR REPLACE INTO settings VALUES ('survival', 'discord', ?)").run(JSON.stringify({ ...DEFAULT_SERVER_DISCORD, guild: "1".repeat(18) })),
    messages: () => messagesNow(db, parts.clock()),
    set: (value: object) => db.prepare("INSERT OR REPLACE INTO settings VALUES ('survival', 'join', ?)").run(JSON.stringify({ ...DEFAULT_JOIN_PAGE, ...value })),
    change: async (id: string, changes: object) => expect((await adam.call("PATCH", `/api/accounts/${id}`, changes))[0]).toBe(204),
    /** One more name from there is the last of the hour. */
    almost: (from: string) => {
      for (let i = 1; i < ADDRESS_NAMES; i++) parts.addressNames.use(from);
      return () => parts.addressNames.waitOf(from) > 0;
    },
    /** The game has the whitelist only once go is called. It needs PATIENT. */
    async later(work: () => Promise<unknown>) {
      game.deaf = true;
      game.ran.length = 0;
      const ends = work();
      await expect.poll(() => game.ran, { timeout: 4000 }).toContain("whitelist list");
      return { ends, go: () => void (game.names = all.file().map(({ name }) => name)) };
    },
    ids,
  };
}

test("a direct link puts the player on the whitelist at once, counts, says who made it, and the answer page has the address", async () => {
  const { start, make, mira, look, ask, answer, rows, file, game, used, asks, log, db } = await filled();
  await start();
  const { id, token } = await make({ uses: 2, name: "Forum" }, mira);
  const stream = await mira.listen();
  const links = () => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === "survival" ? [event.server.links] : [])).at(-1);
  expect(links()).toMatchObject([{ id, name: "Forum", by: "mira", uses: 2, used: 0, direct: true, note: "off" }]);
  expect(await look(token)).toMatchObject({ status: "open", direct: true, discord: null, expiresIn: null, page: { note: "off" } });
  const said = (await ask(token, "MOSSFOX", undefined, "Hi")) as { answer: string };
  expect(said).toEqual(SENT);
  expect([rows(), file(), game.names, asks(), used(), log()]).toEqual([[["survival", FOX, "Mossfox"]], [fox], ["Mossfox"], [], [1], ['joinedByLink server survival {"player":"Mossfox","account":"mira"}']]);
  expect(links()).toMatchObject([{ used: 1 }]);
  expect(mira.seen()).toEqual(["Mossfox"]);
  const page = await answer(said.answer);
  expect(page).toEqual({ status: "accepted", server: "survival", accent: null, icon: null, look: expect.anything(), player: "Mossfox", address: expect.any(String), maintenance: false });
  expect(JSON.stringify([said, page, await look(token)])).not.toMatch(new RegExp(`mira|Forum|${FOX}`));
  for (const secret of [token, said.answer]) expect([db.serialize().includes(secret), stream.text().includes(secret)]).toEqual([false, false]);
  expect(await ask(token, "TinkerTom")).toEqual(SENT);
  expect([await ask(token, "lena_baut"), await look(token), links()]).toEqual(["used", { status: "used" }, []]);
});

test("whoever may not make links makes no direct one, and it never has a note", async () => {
  const { as, adam, open, make, ask, set, links } = await filled();
  for (const note of ["optional", "required"]) expect(await adam.call("POST", LINKS, { ...USUAL, note })).toEqual([400, { error: "invalid" }]);
  for (const direct of [1, "true", null]) expect(await adam.call("POST", LINKS, { ...USUAL, direct })).toEqual([400, { error: "invalid" }]);
  expect([(await (await as("jonas")).call("POST", LINKS, USUAL))[0], (await open().call("POST", LINKS, USUAL))[0]]).toEqual([403, 401]);
  expect(links()).toEqual([]);
  // The server's own value is for links from Discord.
  set({ note: "required" });
  expect(await ask((await make()).token)).toEqual(SENT);
});

test("30 at the same moment and 60 in all get in by one link without a limit, which works after 31 days until it is ended", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { start, make, adam, look, ask, answer, rows, game, used, crowd, log } = await filled({ lists: { ...QUICK.lists, waits: 15_000 } });
  await start();
  const [any, forever, usual] = [await make({ lasts: DAY, uses: null, name: "Forum" }), await make(FOREVER), await make({ lasts: DAY })];
  expect(await look(any.token)).toEqual(await look(usual.token));
  expect(await look(forever.token)).toEqual(await look(usual.token));
  const names = crowd(60);
  const first = await Promise.all(names.slice(0, 30).map((name) => ask(any.token, name)));
  expect(first).toEqual(Array(30).fill(SENT));
  vi.setSystemTime(Date.now() + 31 * DAY);
  expect([await look(any.token), await ask(any.token, names[30])]).toEqual([{ status: "expired" }, "expired"]);
  for (const name of names.slice(30)) expect(await ask(forever.token, name)).toEqual(SENT);
  expect([rows().length, game.names.length, log().length, used()[1]]).toEqual([60, 60, 60, 30]);
  expect(await answer((first[0] as { answer: string }).answer)).toBeNull();
  await adam.signIn("adam");
  expect(await adam.call("DELETE", `${LINKS}/${forever.id}`)).toEqual([204, ""]);
  expect(await ask(forever.token)).toBe("expired");
});

test("a refused, listed, wrong or unknown name uses nothing up and logs nothing", async () => {
  const { start, make, ask, adam, used, answers, log, rows, playerCalled, players, db, free } = await filled();
  await start();
  const { token } = await make();
  await adam.call("PUT", "/api/servers/survival/whitelist/TinkerTom");
  const before = [rows(), log()];
  playerCalled.mockClear();
  putOnList(db, "bans", "Mossfox", FOX);
  expect([await ask(token, "MOSSFOX"), await ask(token, "tinkertom")]).toEqual(["refused", "listed"]);
  expect([await ask(token, "@a"), playerCalled.mock.calls]).toEqual([[400, { error: "invalid" }], []]);
  expect((await ask(token, "Nobody")) as unknown[]).toMatchObject([expect.any(Number), { error: "noSuchPlayer" }]);
  // Tom has a new name today, and is on the list under the old one.
  players.set("tomtoday", { name: "TomToday", uuid: TOM });
  expect(await ask(token, "TomToday")).toBe("listed");
  expect([used(), answers(), rows(), log()]).toEqual([[0], [], ...before]);
  free();
  expect(await ask(token)).toEqual(SENT);
});

test("someone taken off in the game just now gets in again", async () => {
  const { start, make, ask, adam, put, file, game } = await filled({ lists: { ...QUICK.lists, look: 60_000 } });
  await start();
  for (const name of ["Mossfox", "TinkerTom"]) await adam.call("PUT", `/api/servers/survival/whitelist/${name}`);
  put([tom]);
  game.names = ["TinkerTom"];
  expect(await ask((await make()).token)).toEqual(SENT);
  expect(file().map(({ uuid }) => uuid).sort()).toEqual([FOX, TOM]);
});

test("two sends for the last use: one gets in, the other reads used and is not on the whitelist", async () => {
  const { start, make, ask, rows, file, game, used, answers, log } = await filled();
  await start();
  const { token } = await make();
  const both = await Promise.all([ask(token), ask(token, "TinkerTom")]);
  expect(both).toEqual(expect.arrayContaining([SENT, "used"]));
  expect([rows().length, file().length, game.names.length, used(), answers().length, log().length]).toEqual([1, 1, 1, [1], 1, 1]);
  const other = await make({ uses: 5 });
  expect(await Promise.all([ask(other.token, "lena_baut"), ask(other.token, "lena_baut")])).toEqual(expect.arrayContaining([SENT, "listed"]));
  expect(used()).toEqual([1, 1]);
});

test("what changes while the game is asked takes the player off again, with the fitting answer", async () => {
  const { start, later, make, mira, adam, ask, rows, file, used, answers, log, set, change, db, ids, game, request, asks, ban, banIn, free } = await filled(PATIENT);
  await start();
  request(fox, null, "creative");
  const cases: [said: string, during: (id: string) => unknown, by?: typeof mira][] = [
    ["expired", (id) => adam.call("DELETE", `${LINKS}/${id}`)],
    ["used", (id) => db.prepare("UPDATE joinLinks SET used = uses WHERE id = ?").run(id)],
    ["expired", () => set({ links: false })],
    ["refused", () => ban("Mossfox", HOUR)],
    ["refused", () => banIn(fox)],
    ["expired", () => change(ids.mira, { servers: { survival: "helper" } }), mira],
  ];
  for (const [i, [said, during, by]] of cases.entries()) {
    free();
    set({});
    Object.assign(game, { deaf: false, names: [] });
    const { id, token } = await make({ uses: 5 }, by);
    const { ends, go } = await later(() => ask(token));
    expect(rows()).toHaveLength(1);
    await during(id);
    go();
    expect([i, await ends, rows(), file()]).toEqual([i, said, [], []]);
  }
  expect([answers(), log(), asks(), used().filter((one) => one === 1)]).toEqual([[], [], ["Mossfox"], []]);
});

test("a server removed while the game is asked keeps nothing and answers as an unknown link", async () => {
  const { start, later, make, ask, look, db, parts, answers, rows } = await filled(PATIENT);
  await start();
  const { token } = await make();
  const { ends, go } = await later(() => ask(token));
  parts.sessions.change(() => forgetServer(db, "survival", 7));
  go();
  expect([await ends, await look(token), answers(), rows()]).toEqual(["expired", { status: "expired" }, [], []]);
});

test("what changes during the lookup is found before the game is asked", async () => {
  const { start, make, adam, ask, game, rows, playerCalled, players, ban, banIn, free } = await filled();
  await start();
  for (const [said, during] of [["refused", () => ban("Mossfox", HOUR)], ["refused", () => banIn(fox)], ["expired", (id: string) => adam.call("DELETE", `${LINKS}/${id}`)]] as const) {
    free();
    const { id, token } = await make();
    playerCalled.mockImplementationOnce(async () => (await during(id), (game.ran.length = 0), players.get("mossfox")!));
    expect([await ask(token), rows(), game.ran]).toEqual([said, [], []]);
  }
});

test("someone banned in the game a moment ago is refused before it gets the list, and one whose ban there is over gets in", async () => {
  const { make, ask, banIn, bans, put, db, used, rows, game, start } = await filled();
  await start();
  const { token } = await make();
  banIn(fox);
  game.ran.length = 0;
  expect([await ask(token), rows(), used(), game.ran, db.prepare("SELECT count(*) FROM bans").pluck().get()]).toEqual(["refused", [], [0], [], 0]);
  put(bans().map((one) => ({ ...one, expires: "2026-01-01 10:00:00 +0000" })), "survival", "banned-players.json");
  expect(await ask(token)).toEqual(SENT);
});

test("a ban that is on its way while the game is asked wins, and the bot tells nobody that they can join", async () => {
  const { start, later, make, ask, db, rows, file, used, answers, log, request, asks, ban, bans, tie, messages } = await filled(PATIENT);
  await start();
  tie();
  request(fox, "1");
  const { token } = await make();
  const { ends, go } = await later(() => ask(token));
  // A ban for ever waits for the whitelist before it is in the database.
  const banned = ban("Mossfox");
  await expect.poll(bans, { timeout: 3000 }).toHaveLength(1);
  expect(db.prepare("SELECT (SELECT count(*) FROM bans), (SELECT count(*) FROM banTries)").raw().get()).toEqual([0, 1]);
  go();
  expect(["later", "refused"]).toContain(await ends);
  expect(await banned).toEqual([204, ""]);
  expect([rows(), file(), used(), answers(), log(), asks(), messages()]).toEqual([[], [], [0], [], [], [], []]);
  expect(await ask(token)).toBe("refused");
});

test("what is left of a ban that the game did not take is later, and once it is taken back they get in", async () => {
  const { start, make, ask, rows, used, game, ban, parts, put, db } = await filled();
  put([], "survival", "banned-players.json");
  await start();
  const { token } = await make();
  game.bans = false;
  expect(await ban("Mossfox")).toEqual([503, { error: "notTaken" }]);
  await parts.bans.look("survival");
  db.prepare("INSERT INTO banTries VALUES ('survival', ?, 'a secret reason')").run(FOX);
  expect([await ask(token), rows(), used()]).toEqual(["later", [], [0]]);
  await parts.bans.look("survival");
  expect(await ask(token)).toEqual(SENT);
});

test("an open request from Discord closes as accepted, and the bot has one message for that person", async () => {
  const { start, make, ask, request, asks, tie, messages, used } = await filled();
  await start();
  tie();
  request({ ...fox, name: "OldFox" }, "1");
  request(tom, "2");
  expect(await ask((await make()).token)).toEqual(SENT);
  expect([asks(), used(), messages()]).toEqual([["TinkerTom"], [1], [expect.objectContaining({ discordId: "1", server: "survival", player: "Mossfox", accepted: true, language: "en" })]]);
});

test("strangers at a slow game get in between the bans of the team once at most", async () => {
  const { start, make, ask, crowd, ban, rows, game, used } = await filled({ lists: { ...QUICK.lists, most: 1000, waits: 15_000 } });
  await start();
  const { token } = await make(FOREVER);
  const names = crowd(14);
  game.slow = 40;
  const all = names.slice(4).map((name) => ask(token, name));
  await expect.poll(() => used()[0]).toBe(1);
  const before = rows().length;
  expect(await Promise.all(names.slice(0, 4).map((name) => ban(name)))).toEqual(Array(4).fill([204, ""]));
  expect(rows().length - before).toBeLessThanOrEqual(1);
  expect(await Promise.all(all)).toEqual(Array(10).fill(SENT));
});

test("a game that says no or nothing is later: nobody is on the list, nothing is used up, but the name counts", async () => {
  for (const how of ["deaf", "mute"] as const) {
    const { start, make, ask, rows, file, game, used, answers, log, almost, place } = await filled();
    await start();
    const { token } = await make();
    const from = place();
    const isOver = almost(from);
    game[how] = true;
    expect([how, await ask(token, "Mossfox", from)]).toEqual([how, "later"]);
    expect([rows(), file(), used(), answers(), log(), isOver()]).toEqual([[], [], [0], [], [], true]);
    game[how] = false;
    if (how === "deaf") expect(await ask(token)).toEqual(SENT);
  }
});

test("without a line, while it stops, with a full or a broken file it is later too, without a word about the server", async () => {
  const { start, make, ask, rows, db, rcon, used, put, pathOf, almost, place } = await filled();
  const { token } = await make();
  // A folder in the place of the file.
  rmSync(pathOf(), { force: true });
  mkdirSync(pathOf());
  const from = place();
  const isOver = almost(from);
  expect([await ask(token, "Mossfox", from), rows(), isOver()]).toEqual(["later", [], true]);
  rmSync(pathOf(), { recursive: true });
  db.prepare("UPDATE servers SET state = 'stopping' WHERE id = 'survival'").run();
  expect([await ask(token), rows()]).toEqual(["later", []]);
  db.prepare("UPDATE servers SET state = 'offline' WHERE id = 'survival'").run();
  await start();
  await rcon.close();
  await expect.poll(() => ask(token), { timeout: 4000 }).toBe("later");
  db.prepare("UPDATE servers SET state = 'offline' WHERE id = 'survival'").run();
  put(Array.from({ length: 10_000 }, (_, i) => ({ uuid: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, name: `p${i}` })));
  expect([await ask(token), rows().length, used()]).toEqual(["later", 10_000, [0]]);
});

test("a server that is off gets it into the file, and it counts", async () => {
  const { make, ask, file, used, game, answer } = await filled();
  const { answer: token } = (await ask((await make()).token)) as { answer: string };
  expect([file(), used(), game.ran, await answer(token)]).toMatchObject([[fox], [1], [], { status: "accepted" }]);
});

test("a send that waited too long in the line is later right then, and its name counts", async () => {
  const { start, make, ask, parts, rows, used, almost, place, game } = await filled({ lists: { ...QUICK.lists, waits: 150 } });
  await start();
  const { token } = await make();
  const from = place();
  const isOver = almost(from);
  game.ran.length = 0;
  let free = false;
  const line = parts.whitelist.strangers("survival", async () => void (await sleep(800), (free = true)));
  expect([await ask(token, "Mossfox", from), free, rows(), used(), isOver()]).toEqual(["later", false, [], [0], true]);
  // Nothing comes after the answer.
  await line;
  await parts.whitelist.strangers("survival", async () => {});
  expect([rows(), used(), game.ran]).toEqual([[], [0], []]);
});

test("many sends of a listed name at a game that says nothing: each has its answer in time, and the line is free again", async () => {
  const { start, make, ask, adam, game, crowd, parts } = await filled();
  await start();
  const { token } = await make(FOREVER);
  await adam.call("PUT", "/api/servers/survival/whitelist/TinkerTom");
  game.mute = true;
  // Now the game has to read the list again at each look.
  expect(await ask(token)).toBe("later");
  const began = performance.now();
  const took = async (work: Promise<unknown>) => [await work, performance.now() - began] as const;
  const all = await Promise.all([...Array.from({ length: 20 }, () => took(ask(token, "TinkerTom"))), took(ask(token, crowd(1)[0]))]);
  expect(Math.max(...all.map(([, ms]) => ms))).toBeLessThan(parts.whitelist.strangersWait + 2 * QUICK.lists.most);
  expect([all[0][0], ...all.slice(-2).map(([said]) => said)]).toEqual(["listed", "later", "later"]);
  // One look can still run.
  const late = performance.now();
  await parts.whitelist.strangers("survival", async () => {});
  expect(performance.now() - late).toBeLessThan(4 * QUICK.lists.most);
});

test("someone whose link ends is taken off too when the game writes its own list in between", async () => {
  const { start, later, make, adam, ask, rows, file, put, used, answers, log, game } = await filled(PATIENT);
  await start();
  const { id, token } = await make({ uses: 5 });
  const { ends, go } = await later(() => ask(token));
  await adam.call("DELETE", `${LINKS}/${id}`);
  put([...file(), tom]);
  game.deaf = false;
  go();
  expect([await ends, rows(), file()]).toEqual(["expired", [["survival", TOM, "TinkerTom"]], [tom]]);
  expect([used(), answers(), log()]).toEqual([[], [], []]);
});

test.each(["put", "accept"] as const)("someone the team puts on while their link fails stays, also when the game wrote its own list: %s", async (how) => {
  const { start, later, make, adam, ask, rows, file, put, log, request, tie, game } = await filled(PATIENT);
  await start();
  tie();
  const asked = request(fox, "1");
  const { id, token } = await make({ uses: 5 });
  const { ends, go } = await later(() => ask(token));
  await adam.call("DELETE", `${LINKS}/${id}`);
  put([...file(), tom]);
  const team = how === "put" ? adam.call("PUT", "/api/servers/survival/whitelist/Mossfox") : adam.call("POST", `/api/servers/survival/requests/${asked}`, { accept: true });
  // It waits for the line by now.
  await sleep(100);
  game.deaf = false;
  go();
  expect([how, await ends, await team]).toEqual([how, "expired", [204, ""]]);
  expect([rows().length, file().map(({ uuid }) => uuid).sort(), log()]).toEqual([2, [FOX, TOM], [`${how === "put" ? "listed" : "accepted"} adam survival {"player":"Mossfox"}`]]);
});

test.each(["was written by the game", "could not be written back at first"])("someone whose link ends is off, and their request from Discord stays open: the list %s", async (how) => {
  const { start, later, make, adam, ask, rows, file, put, parts, request, asks, tie, messages, game } = await filled(PATIENT);
  await start();
  tie();
  request(fox, "1");
  const { id, token } = await make({ uses: 5 });
  const { ends, go } = await later(() => ask(token));
  await adam.call("DELETE", `${LINKS}/${id}`);
  if (how === "could not be written back at first") meanwhile.push(() => { throw new Error("EIO"); });
  else put([...file(), tom]);
  game.deaf = false;
  go();
  expect([how, await ends]).toEqual([how, "expired"]);
  await parts.whitelist.look("survival");
  expect([how, rows().filter((row) => (row as string[])[1] === FOX), file().filter(({ uuid }) => uuid === FOX), asks(), messages()]).toEqual([how, [], [], ["Mossfox"], []]);
});

test("Mojang down is later, and the name is given back", async () => {
  const { make, ask, playerCalled, almost, place, used } = await filled();
  const { token } = await make();
  const from = place();
  const isOver = almost(from);
  for (const code of ["mojangDown", "wait"] as const) {
    playerCalled.mockRejectedValueOnce(new Refusal(code));
    expect([await ask(token, "Mossfox", from), isOver(), used()]).toEqual(["later", false, [0]]);
  }
});

test("when the game does not let go of them either they are off both lists, and off in the game once it reads again", async () => {
  const { start, later, make, mira, ask, rows, file, put, used, log, game } = await filled({ lists: { ...QUICK.lists, most: 1000, waits: 15_000 } });
  await start();
  const { id, token } = await make({}, mira);
  const { ends, go } = await later(() => ask(token));
  await mira.call("DELETE", `${LINKS}/${id}`);
  put([...file(), tom]);
  go();
  expect([await ends, file(), rows(), used(), log()]).toEqual(["expired", [tom], [["survival", TOM, "TinkerTom"]], [], []]);
  expect(game.names).toContain("Mossfox");
  game.deaf = false;
  await expect.poll(() => game.names, { timeout: 4000 }).toEqual(["TinkerTom"]);
});

test.each([
  ["their link ends", "once"],
  ["their link ends", "never"],
  ["the game does not take them", "once"],
  ["the game does not take them", "never"],
])("%s and the list can be written back %s: off with an open request, or the log says by whose link they came", async (why, how) => {
  const { start, later, make, mira, ask, rows, file, parts, request, asks, tie, messages, used, log } = await filled({ lists: { ...QUICK.lists, most: 1000, waits: 15_000 } });
  await start();
  tie();
  request(fox, "1");
  const { id, token } = await make({ uses: 5 }, mira);
  const stream = await mira.listen();
  const ends = why === "their link ends";
  const sent = await later(() => ask(token));
  if (ends) await mira.call("DELETE", `${LINKS}/${id}`);
  meanwhile.push(...Array.from({ length: how === "once" ? 1 : 10 }, () => () => { throw new Error("EIO"); }));
  if (ends) sent.go();
  const stays = how === "never";
  expect(await sent.ends).toBe(ends ? "expired" : stays ? "listed" : "later");
  await parts.whitelist.look("survival");
  expect([rows().length, file().length, asks(), messages().length, log()]).toEqual(stays ? [1, 1, [], 1, ['joinedByLink server survival {"player":"Mossfox","account":"mira"}']] : [0, 0, ["Mossfox"], 0, []]);
  expect(used()).toEqual(ends ? [] : [0]);
  const seen = stream.heard().flatMap((event) => (event.type === "server" && event.server.id === "survival" ? [event.server] : [])).at(-1)!;
  expect([seen.whitelist, seen.requests?.length]).toEqual(stays ? [["Mossfox"], 0] : [[], 1]);
});

test("Mojang slower than the line may take: down gives the name back, and a late answer puts nobody on the list", async () => {
  const { start, make, ask, playerCalled, almost, place, used, rows, game } = await filled({ lists: { ...QUICK.lists, waits: 150 } });
  await start();
  const { token } = await make();
  const from = place();
  const isOver = almost(from);
  playerCalled.mockImplementationOnce(() => sleep(250).then(() => Promise.reject(new Refusal("mojangDown"))));
  expect([await ask(token, "Mossfox", from), isOver()]).toEqual(["later", false]);
  game.ran.length = 0;
  playerCalled.mockImplementationOnce(() => sleep(250, fox));
  expect([await ask(token, "Mossfox", from), isOver(), rows(), used(), game.ran]).toEqual(["later", true, [], [0], []]);
});

test("many strangers at a game that does not answer never make the team wait too long", async () => {
  // The one ahead takes this long at most.
  expect(2 * LISTS.most).toBeLessThan(LISTS.waits);
  const { start, make, ask, adam, crowd, game, rows } = await filled();
  await start();
  const { token } = await make(FOREVER);
  game.deaf = true;
  game.ran.length = 0;
  const all = crowd(10).map((name) => ask(token, name));
  await expect.poll(() => game.ran).toContain("whitelist list");
  // busy would be 409.
  expect(await adam.call("PUT", "/api/servers/survival/whitelist/TinkerTom")).toEqual([503, { error: "notTaken" }]);
  expect(await Promise.all(all)).toEqual(Array(10).fill("later"));
  expect(rows()).toEqual([]);
});

test("100 open requests do not count, and every request for the player closes as accepted", async () => {
  const { make, ask, db, request, asks, answer } = await filled();
  const asking = await make({ direct: false, note: "off" });
  const { answer: theirs } = (await ask(asking.token)) as { answer: string };
  request({ ...fox, name: "OldFox" }, "1");
  request(fox, "2", "creative");
  for (let i = 0; i < MAX_REQUESTS; i++) request({ uuid: LENA, name: "lena_baut" });
  const direct = await make({ uses: 5 });
  expect([await ask(asking.token, "TinkerTom"), await ask((await make({ direct: false })).token, "TinkerTom")]).toEqual(["used", "later"]);
  expect(await answer(theirs)).toMatchObject({ status: "waiting" });
  expect(await ask(direct.token)).toEqual(SENT);
  expect(await answer(theirs)).toMatchObject({ status: "accepted", player: "Mossfox" });
  expect([asks().filter((name) => name !== "lena_baut"), db.prepare("SELECT count(*) FROM discordNames").pluck().get()]).toEqual([["Mossfox"], 0]);
});

test("the answer page says so after a restart and for 30 days, and is unknown once the player is off the list, banned or the server gone", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { make, ask, adam, answer, given, db, parts } = await filled();
  const { token } = await make({ uses: 5 });
  const [first, second] = [(await ask(token)) as { answer: string }, (await ask(token, "TinkerTom")) as { answer: string }];
  const next = testParts({ ...given, db });
  onTestFinished(() => (next.control.close(), next.whitelist.close()));
  const again = browser(buildApp(next));
  expect((await again.call("GET", `/api/join/answer/${first.answer}`))[1]).toMatchObject({ status: "accepted", player: "Mossfox" });
  putOnList(db, "bans", "Mossfox", FOX);
  expect([await answer(first.answer), await answer(second.answer)]).toEqual([null, expect.objectContaining({ status: "accepted" })]);
  db.exec("DELETE FROM bans");
  await adam.call("DELETE", "/api/servers/survival/whitelist/Mossfox");
  expect(await answer(first.answer)).toBeNull();
  vi.setSystemTime(Date.now() + 30 * DAY - 1000);
  expect(await answer(second.answer)).toMatchObject({ status: "accepted" });
  parts.sessions.change(() => forgetServer(db, "survival", 7));
  expect(await answer(second.answer)).toBeNull();
});

test("switched off it pauses, and a right or a password that goes ends it", async () => {
  const { make, mira, ask, set, change, ids, rows, links } = await filled();
  const { token } = await make({}, mira);
  set({ links: false });
  expect(await ask(token)).toBe("expired");
  set({});
  expect(await ask(token)).toEqual(SENT);
  const next = await make({}, mira);
  await change(ids.mira, { password: "a brand new password" });
  expect([await ask(next.token, "TinkerTom"), rows().length, links().length]).toEqual(["expired", 1, 0]);
});

test("someone put on the list in the game in the same moment is in, once", async () => {
  const { make, ask, put, file, used, log } = await filled();
  const { token } = await make({ uses: 5 });
  meanwhile.push(() => put([fox]));
  expect(await ask(token)).toBe("listed");
  expect([file(), used(), log()]).toEqual([[fox], [0], []]);
  // Someone else changed the file: the change comes on top.
  meanwhile.push(() => put([fox, tom]));
  expect(await ask(token, "lena_baut")).toEqual(SENT);
  expect([file().map(({ uuid }) => uuid).sort(), used(), log().length]).toEqual([[FOX, TOM, LENA], [1], 1]);
});

test("when the end of the change cannot be written the player is taken off again, and nothing counts", async () => {
  const { start, make, ask, db, rows, file, used, answers, log } = await filled();
  await start();
  const { token } = await make();
  db.exec("CREATE TRIGGER full BEFORE INSERT ON activity WHEN NEW.kind = 'joinedByLink' BEGIN SELECT RAISE(ABORT, 'disk'); END");
  expect(await ask(token)).toBe("later");
  expect([rows(), file(), used(), answers(), log()]).toEqual([[], [], [0], [], []]);
  db.exec("DROP TRIGGER full");
  expect(await ask(token)).toEqual(SENT);
});

test("Specula ends in the middle: whoever came into the file is in without a use, whoever did not can send again", async () => {
  for (const written of [false, true]) {
    const { make, ask, db, put, parts, given, rows, used, file } = await filled();
    const { token } = await make();
    db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES ('survival', ?, 'Mossfox')").run(FOX);
    put(written ? [lena, fox] : [lena]);
    parts.whitelist.close();
    const next = testParts({ ...given, db });
    onTestFinished(() => (next.control.close(), next.whitelist.close()));
    await next.whitelist.look("survival");
    expect([rows().length, used()]).toEqual([written ? 2 : 1, [0]]);
    expect(await ask(token)).toEqual(written ? "listed" : SENT);
    expect([file().length, used()]).toEqual([2, [written ? 0 : 1]]);
  }
});

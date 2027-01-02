import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { forgetServer } from "./forgetServer.ts";
import { serverNow } from "./servers.ts";
import { filled as withGame, FOX, fox, LENA, lena, NEW, QUICK, TOM, tom } from "./testGame.ts";
import { testParts } from "./testParts.ts";

/** What someone else does right before each of the next writes of a whitelist. */
const meanwhile = vi.hoisted(() => [] as (() => void)[]);
vi.mock(import("./playerLists.ts"), async (original) => {
  const real = await original();
  return { ...real, writeWhitelist: async (...given) => (meanwhile.shift()?.(), real.writeWhitelist(...given)) };
});
beforeEach(() => void (meanwhile.length = 0));

const DONE = [204, ""];
const refused = (status: number, error: string) => [status, { error }];
const GONE = refused(410, "gone");
const BANNED = refused(409, "banned");
const answer = (id: string, accept: unknown = true, server = "survival") => ["POST", `/api/servers/${server}/requests/${encodeURIComponent(id)}`, { accept }] as const;

const PATIENT = { lists: { ...QUICK.lists, most: 4000, waits: 15_000 } };
async function filled(given: Parameters<typeof withGame>[0] = {}) {
  const all = await withGame(given);
  const { db } = all;
  return {
    ...all,
    /** A request that is open. discord is their id, their name is made of it. */
    ask: ({ uuid, name }: typeof fox, discord: number | null = null, server = "survival") =>
      String(db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES (?, ?, ?, ?, ?, 0)").run(server, uuid, name, discord && String(discord), discord && `person${discord}`).lastInsertRowid),
    /** The player with this id is banned, called name in the list of bans. */
    ban: ({ uuid, name }: typeof fox) => void db.prepare("INSERT INTO bans (server, uuid, name, reason, source, created) VALUES ('survival', ?, ?, 'a secret reason', 'Rcon', 0)").run(uuid, name),
    free: () => void db.exec("DELETE FROM bans"),
    asks: () => db.prepare("SELECT id FROM joinRequests ORDER BY id").pluck().all().map(String),
    names: () => db.prepare("SELECT server, uuid, name, discordId, discordName FROM discordNames ORDER BY rowid").raw().all(),
    log: () => db.prepare("SELECT kind, name, server, details FROM activity ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")).filter((line) => /^(accepted|declined|listed)/.test(line)),
    /** What a page shows of the server now. */
    async shows(name: string) {
      const page = all.open();
      await page.signIn(name);
      const stream = await page.listen();
      return { text: stream.text, last: () => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === "survival" ? [event.server] : [])).at(-1)! };
    },
    /** The game has the whitelist only once go is called. It needs PATIENT. */
    async later(work: () => Promise<unknown>) {
      all.game.deaf = true;
      all.game.ran.length = 0;
      const ends = work();
      // By then the file is written.
      await expect.poll(() => all.game.ran, { timeout: 4000 }).toContain("whitelist list");
      return { ends, go: () => void (all.game.names = all.file().map(({ name }) => name)) };
    },
  };
}

test("accepting puts the player of the request on the whitelist, closes every request for them, keeps who asked and says who did it", async () => {
  const { as, start, ask, asks, names, rows, file, game, log, shows } = await filled();
  await start();
  const first = ask(fox, 1);
  ask({ ...fox, name: "OldFox" }, 2);
  ask(fox);
  const [other, elsewhere] = [ask(tom, 3), ask(fox, 1, "creative")];
  const [mira, jonas] = [await shows("mira"), await shows("jonas")];
  expect(await (await as("jonas")).call(...answer(first))).toEqual(DONE);
  expect([rows(), file(), game.names, asks()]).toEqual([[["survival", FOX, "Mossfox"]], [fox], ["Mossfox"], [other, elsewhere]]);
  expect(names()).toEqual([["survival", FOX, "Mossfox", "1", "person1"]]);
  expect(log()).toEqual(['accepted jonas survival {"player":"Mossfox"}']);
  expect(mira.last()).toMatchObject({ whitelist: ["Mossfox"], discordNames: [{ player: "Mossfox", discord: "person1" }], requests: [{ id: other }] });
  expect(jonas.last()).toMatchObject({ whitelist: [], discordNames: [], requests: [{ id: other }] });
  expect(mira.text()).not.toMatch(new RegExp(`${FOX}|discordId`));
});

test("declining closes only that one and keeps nobody", async () => {
  const { as, start, ask, asks, names, rows, game, log, shows } = await filled();
  await start();
  const [first, second] = [ask(fox, 1), ask(fox, 2)];
  const mira = await shows("mira");
  game.ran.length = 0;
  expect(await (await as("adam")).call(...answer(first, false))).toEqual(DONE);
  expect([asks(), rows(), names(), log(), mira.last().requests.length, game.ran]).toEqual([[second], [], [], ['declined adam survival {"player":"Mossfox"}'], 1, []]);
});

test("whoever may answer there can, nobody else, and only with a whole answer", async () => {
  const { as, ask, asks, fill, log, open } = await filled();
  await fill.account("nora", { roles: { creative: "admin" } });
  const id = ask(fox, 1);
  for (const accept of [true, false]) {
    expect(await open().call(...answer(id, accept))).toEqual(refused(401, "signedOut"));
    expect(await (await as("nora")).call(...answer(id, accept))).toEqual(refused(404, "unknown"));
  }
  const jonas = await as("jonas");
  expect([await jonas.call(...answer(id, true, "creative")), await jonas.call(...answer(id, true, "old"))]).toEqual(Array(2).fill(refused(404, "unknown")));
  for (const body of [undefined, {}, [], { accept: "true" }, { accept: 1 }, { accept: null }, { accept: true, by: "x" }]) expect([body, await jonas.call("POST", answer(id)[1], body)]).toEqual([body, refused(400, "invalid")]);
  expect([asks(), log()]).toEqual([[id], []]);
  for (const name of ["jonas", "mira", "adam", "olivia"]) for (const accept of [true, false]) expect([name, await (await as(name)).call(...answer(ask(accept ? tom : fox), accept))]).toEqual([name, DONE]);
});

test("a request that is not open there is gone, both ways", async () => {
  const { as, ask, asks, rows, log } = await filled();
  const [id, elsewhere] = [ask(fox, 1), ask(fox, 1, "creative")];
  const page = await as("adam");
  for (const accept of [true, false]) for (const wrong of ["0", "-1", "99", `0${id}`, `${id}.0`, "x", "1' OR '1", "9".repeat(300), elsewhere]) expect([wrong, await page.call(...answer(wrong, accept))]).toEqual([wrong, GONE]);
  expect([asks(), rows(), log()]).toEqual([[id, elsewhere], [], []]);
  await page.call(...answer(id, false));
  expect([await page.call(...answer(id)), await page.call(...answer(id, false)), rows(), log().length]).toEqual([GONE, GONE, [], 1]);
});

test("nobody gets in while a ban lasts, for the player or for the person in Discord, also under a new user name, and declining still works", async () => {
  const { as, ask, asks, rows, log, db, names, ban, free: unban } = await filled();
  const page = await as("jonas");
  await page.call(...answer(ask(tom, 1)));
  const [foxAsks, again, free, byLink] = [ask(fox, 2), ask({ uuid: NEW, name: "SecondOne" }, 1), ask({ uuid: LENA, name: "lena_baut" }, 3), ask({ uuid: NEW, name: "ThirdOne" })];
  db.exec("UPDATE joinRequests SET discordName = 'new.name' WHERE discordId = '1'");
  const before = [rows(), names(), log()];
  ban(fox);
  expect(await page.call(...answer(foxAsks))).toEqual(BANNED);
  unban();
  ban(tom);
  expect(await page.call(...answer(again))).toEqual(BANNED);
  expect([asks(), rows(), names(), log()]).toEqual([[foxAsks, again, free, byLink], ...before]);
  expect([await page.call(...answer(free)), await page.call(...answer(byLink)), await page.call(...answer(again, false))]).toEqual([DONE, DONE, GONE]);
  expect([await page.call(...answer(ask(fox, 1), false)), asks()]).toEqual([DONE, [foxAsks]]);
});

test("whoever has the old user name of a banned person today gets in", async () => {
  const { as, ask, db, ban } = await filled();
  const page = await as("jonas");
  await page.call(...answer(ask(tom, 1)));
  ban(tom);
  const id = ask(fox, 2);
  db.exec("UPDATE joinRequests SET discordName = 'person1'");
  expect(await page.call(...answer(id))).toEqual(DONE);
});

test("only the id of a banned player counts: under a new name they stay out, and someone else with the old one gets in, as does the person behind that one", async () => {
  const { as, ask, ban } = await filled();
  const page = await as("jonas");
  // Their player has the name that a banned one had once.
  await page.call(...answer(ask(tom, 1)));
  ban({ uuid: NEW, name: "TinkerTom" });
  ban({ uuid: FOX, name: "OldFox" });
  expect([await page.call(...answer(ask(lena, 1))), await page.call(...answer(ask({ ...tom, name: "TomToday" }, 2)))]).toEqual([DONE, DONE]);
  expect([await page.call(...answer(ask(fox, 3))), await page.call(...answer(ask({ uuid: NEW, name: "Neu" }, 4)))]).toEqual([BANNED, BANNED]);
});

test("someone not on the list who has the name of a banned player today gets in", async () => {
  const { as, ask, ban } = await filled();
  ban({ uuid: NEW, name: "Mossfox" });
  expect(await (await as("jonas")).call(...answer(ask(fox, 1)))).toEqual(DONE);
});

test("asking for someone who is on the whitelist already never takes the place of the person behind them", async () => {
  const { as, ask, names, rows, log, ban } = await filled();
  const page = await as("jonas");
  await page.call(...answer(ask(tom, 1)));
  const before = names();
  // Mojang calls them that today, so the form did not know that they are on the list.
  expect(await page.call(...answer(ask({ uuid: TOM, name: "TomToday" }, 2)))).toEqual(DONE);
  expect([names(), rows().length, log()]).toEqual([before, 1, Array(2).fill('accepted jonas survival {"player":"TinkerTom"}')]);
  ban(tom);
  expect([await page.call(...answer(ask(fox, 1))), await page.call(...answer(ask(lena, 2)))]).toEqual([BANNED, DONE]);
});

test("a server that is off gets the file, one that starts too, and one that stops or has no line refuses", async () => {
  const { as, start, ask, asks, file, game, docker, parts, stateIs, log, db, rcon } = await filled();
  const page = await as("jonas");
  expect([await page.call(...answer(ask(fox, 1))), file(), game.ran]).toEqual([DONE, [fox], []]);
  const go = docker.hold("join");
  parts.control.power("survival", "start", () => ({ name: "olivia" }) as never);
  await expect.poll(() => docker.asked.at(-1), { timeout: 3000 }).toBe("join survival");
  expect([await page.call(...answer(ask(tom, 2))), game.ran]).toEqual([DONE, []]);
  go();
  await stateIs("online");
  await expect.poll(() => game.names).toEqual(["TinkerTom", "Mossfox"]);
  const id = ask({ uuid: LENA, name: "lena_baut" }, 3);
  db.exec("UPDATE servers SET state = 'stopping' WHERE id = 'survival'");
  expect(await page.call(...answer(id))).toEqual(refused(503, "busy"));
  db.exec("UPDATE servers SET state = 'online' WHERE id = 'survival'");
  await start();
  await rcon.close();
  await expect.poll(async () => (await page.call(...answer(id)))[1]).toEqual({ error: "noLine" });
  expect([asks(), log().length]).toEqual([[id], 2]);
  expect([await page.call(...answer(id, false)), asks()]).toEqual([DONE, []]);
});

test("when the game does not take it the request stays open, and nothing is kept or logged", async () => {
  const { as, start, ask, asks, rows, file, game, names, log, rcon } = await filled();
  await start();
  const page = await as("jonas");
  const id = ask(fox, 1);
  for (const how of ["deaf", "mute"] as const) {
    game[how] = true;
    expect([how, await page.call(...answer(id))]).toEqual([how, refused(503, "notTaken")]);
    expect([asks(), rows(), file(), names(), log()]).toEqual([[id], [], [], [], []]);
    game[how] = false;
    if (how === "mute") rcon.cut();
  }
  await expect.poll(async () => (await page.call(...answer(id)))[0]).toBe(204);
  expect([asks(), log().length]).toEqual([[], 1]);
});

test("a full list refuses, and the request stays open", async () => {
  const { as, ask, asks, put, log } = await filled();
  const id = ask(fox, 1);
  put(Array.from({ length: 10_000 }, (_, i) => ({ uuid: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, name: `p${i}` })));
  expect([await (await as("jonas")).call(...answer(id)), asks(), log()]).toEqual([refused(409, "full"), [id], []]);
});

test("of two answers at once one works and the other hears that it is gone", async () => {
  const { as, start, ask, asks, later, rows, log, stop } = await filled(PATIENT);
  await start();
  const [mira, jonas] = [await as("mira"), await as("jonas")];
  const [first, second] = [ask(fox, 1), ask(fox, 2)];
  const accepts = await later(() => mira.call(...answer(first)));
  const others = [jonas.call(...answer(first, false)), jonas.call(...answer(first)), jonas.call(...answer(second)), jonas.call(...answer(second, false))];
  accepts.go();
  expect([await accepts.ends, await Promise.all(others)]).toEqual([DONE, Array(4).fill(GONE)]);
  expect([asks(), rows().length, log()]).toEqual([[], 1, ['accepted mira survival {"player":"Mossfox"}']]);
  await stop();
  const both = (accept: boolean, other: boolean) => {
    const id = ask(tom, 3);
    return Promise.all([mira.call(...answer(id, accept)), jonas.call(...answer(id, other))]);
  };
  for (const [accept, other] of [[false, false], [false, true], [true, false], [true, true]]) expect((await both(accept, other)).map(([status]) => status).sort()).toEqual([204, 410]);
  expect(log()).toHaveLength(5);
});

test("whoever loses the right or the session while the game works changes nothing, and a ban in that moment counts", async () => {
  const cases: [number, (all: Awaited<ReturnType<typeof filled>>) => unknown][] = [
    // Without the role the server is not there for them at all.
    [404, ({ db }) => db.exec("DELETE FROM roles")],
    [401, ({ db }) => db.exec("DELETE FROM sessions")],
    [409, ({ ban }) => ban(fox)],
  ];
  for (const [status, change] of cases) {
    const all = await filled(PATIENT);
    await all.start();
    const jonas = await all.as("jonas");
    const id = all.ask(fox, 1);
    const accepts = await all.later(() => jonas.call(...answer(id)));
    await change(all);
    accepts.go();
    expect([String(change), ((await accepts.ends) as [number])[0]]).toEqual([String(change), status]);
    expect([all.asks(), all.rows(), all.file(), all.names(), all.log()]).toEqual([[id], [], [], [], []]);
  }
});

test("they also come off again when the game writes its own list in that moment, with someone an operator put on it", async () => {
  const cases: [number, (all: Awaited<ReturnType<typeof filled>>) => unknown][] = [
    [404, ({ db }) => db.exec("DELETE FROM roles")],
    [409, ({ ban }) => ban(fox)],
    [204, () => {}],
  ];
  for (const [status, change] of cases) {
    const all = await filled(PATIENT);
    const { as, start, game, put, ask, asks, rows, file, names, log, db, parts } = all;
    await start();
    const jonas = await as("jonas");
    const id = ask(fox, 1);
    const accepts = await all.later(() => jonas.call(...answer(id)));
    await change(all);
    put([fox, tom]);
    // Once more, between the look and the write that takes them off.
    if (status !== 204) meanwhile.push(() => put([fox, tom, lena]));
    accepts.go();
    game.deaf = false;
    expect([status, ((await accepts.ends) as [number])[0]]).toEqual([status, status]);
    await parts.whitelist.look("survival");
    const left = status === 204 ? [fox, tom] : [tom, lena];
    expect([status, rows().map((row) => (row as string[])[1]), file().sort((a, b) => a.uuid.localeCompare(b.uuid)), names().length, log().length]).toEqual([status, left.map(({ uuid }) => uuid), left, status === 204 ? 1 : 0, status === 204 ? 1 : 0]);
    expect([status, asks(), db.prepare("SELECT count(*) FROM playerMessages").pluck().get()]).toEqual([status, status === 204 ? [] : [id], 0]);
    await expect.poll(() => [...game.names].sort()).toEqual(left.map(({ name }) => name).sort());
  }
});

test("the same when the game never answers and writes its list all the same: nobody stays on it or hears that they are in", async () => {
  const cases: [number, "accept" | "by hand", (all: Awaited<ReturnType<typeof filled>>) => unknown][] = [
    [404, "accept", ({ db }) => db.exec("DELETE FROM roles")],
    [409, "accept", ({ ban }) => ban(fox)],
    [409, "by hand", ({ ban }) => ban(fox)],
    [204, "accept", () => {}],
  ];
  for (const [status, how, change] of cases) {
    const all = await filled({ lists: { ...QUICK.lists, most: 1000, waits: 15_000 } });
    const { as, start, game, rcon, put, ask, asks, rows, file, log, db, parts } = all;
    db.prepare("INSERT INTO settings (server, section, value) VALUES ('survival', 'discord', ?)").run(JSON.stringify({ ...DEFAULT_SERVER_DISCORD, guild: "100000000000000001", joins: true }));
    await start();
    const page = await as(how === "accept" ? "jonas" : "mira");
    const id = ask(fox, 1);
    game.ran.length = 0;
    game.mute = true;
    const ends = how === "accept" ? page.call(...answer(id)) : page.call("PUT", "/api/servers/survival/whitelist/Mossfox");
    await expect.poll(() => game.ran, { timeout: 4000 }).toContain("whitelist reload");
    await change(all);
    put([fox, tom]);
    expect([status, how, ((await ends) as unknown[])[0]]).toEqual([status, how, status]);
    game.mute = false;
    rcon.cut();
    await parts.whitelist.look("survival");
    const isIn = status === 204;
    const left = isIn ? [FOX, TOM] : [TOM];
    expect([status, how, rows().map((row) => (row as string[])[1]), file().map((one) => one.uuid).sort(), log().length, asks()]).toEqual([status, how, left, left, isIn ? 1 : 0, isIn ? [] : [id]]);
    expect([status, how, db.prepare("SELECT name, accepted FROM playerMessages").raw().all()]).toEqual([status, how, isIn ? [["Mossfox", 1]] : []]);
  }
});

test("a ban or a lost right is found before anything is written, also after waiting for another change", async () => {
  const { as, ask, asks, parts, db, ban, free } = await filled();
  const jonas = await as("jonas");
  const id = ask(fox, 1);
  const written = vi.fn();
  meanwhile.push(written);
  ban(fox);
  expect(await jonas.call(...answer(id))).toEqual(BANNED);
  free();
  const first = parts.whitelist.change("survival", () => (db.exec("DELETE FROM roles"), null));
  expect(await Promise.all([jonas.call(...answer(id)), jonas.call(...answer(id, false)), first])).toEqual([refused(404, "unknown"), refused(404, "unknown"), undefined]);
  expect([asks(), written.mock.calls]).toEqual([[id], []]);
});

test("an answer whose turn comes too late is refused, both ways", async () => {
  const { as, start, ask, asks, game } = await filled({ lists: { ...QUICK.lists, waits: 30 } });
  await start();
  const page = await as("jonas");
  const [first, second] = [ask(fox, 1), ask(tom, 2)];
  game.mute = true;
  expect(await Promise.all([page.call(...answer(first)), page.call(...answer(second)), page.call(...answer(second, false))])).toEqual([refused(503, "notTaken"), refused(503, "busy"), refused(503, "busy")]);
  expect(asks()).toEqual([first, second]);
});

test("a server removed meanwhile keeps nothing", async () => {
  const { as, start, ask, asks, later, rows, names, log, parts, db } = await filled(PATIENT);
  await start();
  const page = await as("adam");
  const id = ask(fox, 1);
  const accepts = await later(() => page.call(...answer(id)));
  const declines = page.call(...answer(id, false));
  parts.sessions.change(() => forgetServer(db, "survival", 7));
  accepts.go();
  // The list of a server that is gone is empty. An answer of the game from before says the same, a later one still has the player.
  expect([DONE, refused(503, "notTaken")]).toContainEqual(await accepts.ends);
  expect([await declines, asks(), rows(), names(), log()]).toEqual([refused(404, "unknown"), [], [], [], []]);
});

test("a server removed right before the game says that it has the list keeps nothing either", async () => {
  const { as, start, ask, asks, later, rows, names, log, parts, db, game } = await filled(PATIENT);
  await start();
  const page = await as("adam");
  const accepts = await later(() => page.call(...answer(ask(fox, 1))));
  parts.sessions.change(() => forgetServer(db, "survival", 7));
  game.names = [];
  expect([await accepts.ends, asks(), rows(), names(), log()]).toEqual([DONE, [], [], [], []]);
});

test("the player is who asked, whatever they are called and whoever has the name today", async () => {
  const { as, ask, rows, put, parts, players, names, log, shows, asks, playerCalled } = await filled();
  const page = await as("jonas");
  // Someone else has the name by now, and is on the list with it.
  players.set("mossfox", { name: "Mossfox", uuid: NEW });
  put([{ uuid: NEW, name: "Mossfox" }]);
  expect(await page.call(...answer(ask(fox, 1)))).toEqual(DONE);
  expect([rows(), playerCalled.mock.calls]).toEqual([[["survival", NEW, "Mossfox"], ["survival", FOX, "Mossfox"]], []]);
  // On the list already under a newer name, which stays.
  put([{ uuid: TOM, name: "TomToday" }]);
  await parts.whitelist.look("survival");
  const id = ask(tom, 2);
  const mira = await shows("mira");
  expect(await page.call(...answer(id))).toEqual(DONE);
  expect([rows(), asks(), log().at(-1), names().at(-1)]).toEqual([[["survival", TOM, "TomToday"]], [], 'accepted jonas survival {"player":"TomToday"}', ["survival", TOM, "TomToday", "2", "person2"]]);
  expect(mira.last()).toMatchObject({ requests: [], discordNames: [{ player: "TomToday", discord: "person2" }, { player: "Mossfox", discord: "person1" }] });
  // Off the list, and another one there has the name: it is not theirs.
  put([{ uuid: NEW, name: "mossfox" }]);
  await parts.whitelist.look("survival");
  expect(mira.last().discordNames).toEqual([{ player: "TomToday", discord: "person2" }]);
  // A name that is none is never written down.
  put([{ uuid: TOM, name: "@a" }]);
  await parts.whitelist.look("survival");
  await page.call(...answer(ask(tom, 2)));
  expect(log().at(-1)).toBe('accepted jonas survival {"player":"TinkerTom"}');
});

test("a request from a link of the team leaves no Discord name, and an older one stays until a newer comes", async () => {
  const { as, ask, names, put, parts } = await filled();
  const page = await as("jonas");
  for (const [discord, left] of [[null, []], [1, ["person1"]], [null, ["person1"]], [2, ["person2"]]] as const) {
    await page.call(...answer(ask(fox, discord)));
    expect(names().map((row) => (row as string[])[4])).toEqual(left);
    put([tom]);
    await parts.whitelist.look("survival");
  }
});

test("coming onto the whitelist by hand or in the game closes their requests, without an answer in the log", async () => {
  const { as, ask, asks, put, parts, log, names, shows, start, game } = await filled();
  const page = await as("mira");
  const other = ask(tom, 3);
  ask(fox, 1);
  ask(fox);
  const elsewhere = ask(fox, 1, "creative");
  const mira = await shows("mira");
  expect(await page.call("PUT", "/api/servers/survival/whitelist/Mossfox")).toEqual(DONE);
  expect([asks(), log(), names(), mira.last().requests.length]).toEqual([[other, elsewhere], ['listed mira survival {"player":"Mossfox"}'], [], 1]);
  await start();
  put([fox, tom]);
  await parts.whitelist.look("survival");
  expect([asks(), log().length, mira.last().requests]).toEqual([[elsewhere], 1, []]);
  // Not when the game did not take them.
  const id = ask({ uuid: LENA, name: "lena_baut" });
  game.deaf = true;
  expect([await page.call("PUT", "/api/servers/survival/whitelist/lena_baut"), asks()]).toEqual([refused(503, "notTaken"), [elsewhere, id]]);
});

test("someone put on the list in the game in the same moment is in, once", async () => {
  const { as, ask, asks, put, rows, log } = await filled();
  const page = await as("jonas");
  const id = ask(fox, 1);
  meanwhile.push(() => put([fox]));
  expect([await page.call(...answer(id)), asks(), rows().length, log()]).toEqual([GONE, [], 1, []]);
  // Someone else came meanwhile: both are in.
  const second = ask(tom, 2);
  meanwhile.push(() => put([fox, { uuid: LENA, name: "lena_baut" }]));
  expect([await page.call(...answer(second)), asks(), rows().length, log().length]).toEqual([DONE, [], 3, 1]);
});

test("Specula ends in the middle: the request is still open and can be answered after the next start", async () => {
  for (const written of [false, true]) {
    const { as, ask, asks, put, rows, log, parts, given, db, names } = await filled();
    const page = await as("jonas");
    const id = ask(fox, 1);
    // SQLite has the player already, the file only when it came that far.
    db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES ('survival', ?, 'Mossfox')").run(FOX);
    put(written ? [tom, fox] : [tom]);
    parts.whitelist.close();
    const next = testParts({ ...given, db });
    onTestFinished(() => (next.control.close(), next.whitelist.close()));
    await next.whitelist.look("survival");
    expect([asks(), rows().length]).toEqual([[id], written ? 2 : 1]);
    expect([await page.call(...answer(id)), asks(), rows().length, log().length, names().length]).toEqual([DONE, [], 2, 1, 1]);
  }
});

/** As after an end of Specula in the middle of an accept: the player is on the list, the request still open. */
async function halfDone() {
  const all = await filled();
  const { db, put, ask, shows } = all;
  const id = ask(fox, 1);
  ask(fox, 2);
  db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES ('survival', ?, 'Mossfox')").run(FOX);
  put([fox]);
  return { ...all, id, mira: await shows("mira"), waits: () => db.prepare("SELECT discordId FROM declines").pluck().all() };
}

test("whoever is on the whitelist already is not declined: the requests close, and nobody hears that they were declined", async () => {
  const { as, id, asks, rows, file, log, mira, waits } = await halfDone();
  expect(await (await as("jonas")).call(...answer(id, false))).toEqual(GONE);
  expect([asks(), rows().length, file(), log(), waits(), mira.last().requests]).toEqual([[], 1, [fox], [], [], []]);
});

test("someone taken off in the game just now is declined like anyone else", async () => {
  const { as, id, asks, rows, log, put, waits } = await halfDone();
  put([tom]);
  expect(await (await as("jonas")).call(...answer(id, false))).toEqual(DONE);
  expect([asks().length, rows(), log(), waits()]).toEqual([1, [["survival", TOM, "TinkerTom"]], ['declined jonas survival {"player":"Mossfox"}'], ["1"]]);
});

test("putting someone on the whitelist who is on it already closes their requests too", async () => {
  const { as, asks, log, mira } = await halfDone();
  expect([await (await as("mira")).call("PUT", "/api/servers/survival/whitelist/Mossfox"), asks(), log(), mira.last().requests]).toEqual([DONE, [], [], []]);
});

test("putting someone on the whitelist who was taken off it just now closes nothing when the game does not take them", async () => {
  const { as, asks, put, game, start } = await halfDone();
  const page = await as("mira");
  await start();
  put([tom]);
  game.names = ["TinkerTom"];
  game.deaf = true;
  expect([await page.call("PUT", "/api/servers/survival/whitelist/Mossfox"), asks().length]).toEqual([refused(503, "notTaken"), 2]);
});

test("thousands of kept Discord names do not hold up the server", async () => {
  const { db, parts } = await filled();
  const many = (table: string, columns: string, values: string) =>
    db.exec(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) INSERT INTO ${table} (${columns}) SELECT ${values} FROM n`);
  many("whitelist", "server, uuid, name", "'survival', printf('%036d', i), 'In' || i");
  many("discordNames", "server, uuid, name, discordId, discordName", "'survival', 'out' || i, 'Out' || i, i, 'person' || i");
  const from = performance.now();
  expect(serverNow(parts, "survival").discordNames).toHaveLength(5000);
  // It took over a second with a search for each.
  expect(performance.now() - from).toBeLessThan(500);
});

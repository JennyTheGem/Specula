import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { Refusal } from "./http/errors.ts";
import { filled as withGame, FOX, fox, LENA, lena, NEW, QUICK, TOM, tom, uuid } from "./testGame.ts";

/** What happens right before each of the next writes, after the file was read. */
const meanwhile = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock(import("./playerLists.ts"), async (original) => {
  const real = await original();
  return { ...real, writeOperators: async (...given) => (await meanwhile.shift()?.(), real.writeOperators(...given)) };
});

const DONE = [204, ""];
const refused = (status: number, error: string) => [status, { error }];
const op = (player: { uuid: string; name: string }, level = 3) => ({ ...player, level, bypassesPlayerLimit: false });

/** Forge for Minecraft 1.12.2, before its start. */
const OLD = "UPDATE servers SET type = 'Forge', version = '1.12.2', loader = '14.23.5.2859', installer = NULL WHERE id = 'survival'";
const deops = (ran: string[]) => ran.filter((one) => /op /.test(one));

/** nora manages Survival and helps on Creative, carl the other way round. */
async function filled({ lists = QUICK.lists } = {}) {
  meanwhile.length = 0;
  const all = await withGame({ lists });
  const { db, fill, opsPath } = all;
  await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  await fill.account("carl", { roles: { survival: "helper", creative: "admin" } });
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    const stream = await page.listen();
    const seen = (server = "survival") => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === server ? [event.server.operators] : []));
    const deop = (player: string, server = "survival") => page.call("DELETE", `/api/servers/${server}/operators/${encodeURIComponent(player)}`);
    return { ...page, seen, deop, type: (command: string) => page.call("POST", "/api/servers/survival/command", { command }) };
  };
  return {
    ...all, as,
    put: (entries: unknown, server?: string) => writeFileSync(opsPath(server), typeof entries === "string" ? entries : JSON.stringify(entries)),
    file: () => JSON.parse(readFileSync(opsPath(), "utf8")) as unknown[],
    /** usercache.json, as the game wrote it last. */
    knows: (entries: { uuid: string; name: string; expiresOn?: string }[]) => writeFileSync(join(opsPath(), "..", "usercache.json"), JSON.stringify(entries.map((one) => ({ expiresOn: "2999-01-01 00:00:00 +0000", ...one })))),
    log: () => db.prepare("SELECT name, details FROM activity WHERE kind = 'deopped' ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")),
    rows: () => db.prepare("SELECT name FROM operators WHERE server = 'survival' ORDER BY name").pluck().all(),
  };
}

test("who manages the server sees its operators, by name or else by id, and nobody else does", async () => {
  const { as, put, parts } = await filled();
  const pages = { olivia: await as("olivia"), adam: await as("adam"), nora: await as("nora"), carl: await as("carl"), mira: await as("mira"), jonas: await as("jonas") };
  put([op(tom), op(fox), op({ uuid: LENA, name: "@a" }), op({ uuid: NEW, name: "mossfox" })]);
  put([op(lena)], "creative");
  for (const id of ["survival", "creative"]) await parts.operators.look(id);
  const now = Object.fromEntries(Object.entries(pages).map(([name, page]) => [name, [page.seen().at(-1), page.seen("creative").at(-1)]]));
  const all = [LENA, "Mossfox", NEW, "TinkerTom"];
  expect(now).toEqual({ olivia: [all, ["lena_baut"]], adam: [all, ["lena_baut"]], nora: [all, []], carl: [[], ["lena_baut"]], mira: [[], undefined], jonas: [[], undefined] });
  // Also right after a reload, and nothing new is told twice.
  expect([(await as("nora")).seen(), (await as("mira")).seen()]).toEqual([[all], [[]]]);
  const before = pages.nora.seen().length;
  await parts.operators.look("survival");
  expect(pages.nora.seen().length).toBe(before);
});

test("a command on the console shows at once, and so does what changed when the server starts and stops", async () => {
  const { as, put, start, stop } = await filled();
  const nora = await as("nora");
  put([op(tom)]);
  await start();
  await expect.poll(() => nora.seen().at(-1)).toEqual(["TinkerTom"]);
  expect(await nora.type("op Mossfox")).toEqual(DONE);
  await expect.poll(() => nora.seen().at(-1)).toEqual(["Mossfox", "TinkerTom"]);
  expect(await nora.type("deop TinkerTom")).toEqual(DONE);
  await expect.poll(() => nora.seen().at(-1)).toEqual(["Mossfox"]);
  put([op(lena)]);
  await stop();
  await expect.poll(() => nora.seen().at(-1)).toEqual(["lena_baut"]);
});

test("a list that is missing, broken or too long changes nothing and is said once, an empty one counts", async () => {
  const { as, put, parts, opsPath, said, rows } = await filled();
  const look = () => parts.operators.look("survival");
  const nora = await as("nora");
  await look();
  expect(said).toEqual([]);
  put([op(fox)]);
  await look();
  const before = nora.seen().length;
  for (const bad of ["", "{}", "[", "null", '[{"uuid":5,"name":"x"}]', Array.from({ length: 10_001 }, (_, i) => op({ uuid: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, name: `p${i}` }))]) {
    put(bad);
    await look();
  }
  rmSync(opsPath());
  await look();
  await look();
  expect([rows(), nora.seen().length]).toEqual([["Mossfox"], before]);
  expect(said).toEqual([expect.stringContaining("Operators of survival: the list is broken"), expect.stringContaining("the list is missing")]);
  put([]);
  await look();
  expect([rows(), nora.seen().at(-1)]).toEqual([[], []]);
});

test("it looks by itself, but at a broken list only once a minute unless it changed", async () => {
  const { put, parts, rows } = await filled();
  put([op(fox)]);
  void parts.operators.begin();
  await expect.poll(rows).toEqual(["Mossfox"]);
  const read = vi.spyOn(JSON, "parse");
  put("[broken");
  await expect.poll(() => read.mock.calls.filter(([text]) => text === "[broken").length).toBe(1);
  await new Promise((done) => setTimeout(done, 200));
  expect(read.mock.calls.filter(([text]) => text === "[broken").length).toBe(1);
  read.mockRestore();
  put([op(tom)]);
  await expect.poll(rows).toEqual(["TinkerTom"]);
});

test("an operator has a face for as long as they are one, and a removed server gets nothing back", async () => {
  const { put, parts, db, rows, said } = await filled();
  const skins = () => db.prepare("SELECT uuid FROM skins ORDER BY uuid").pluck().all();
  put([op(fox), op(tom)]);
  await parts.operators.look("survival");
  expect(skins()).toEqual([FOX, TOM]);
  put([op(tom), op({ uuid: uuid(5), name: "Birke" })]);
  await parts.operators.look("survival");
  expect(skins()).toEqual([TOM, uuid(5)]);
  // While its file is read.
  const look = parts.operators.look("survival");
  for (let i = 0; i < 5; i++) await null;
  db.exec("DELETE FROM operators; UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
  await look;
  expect([rows(), said]).toEqual([[], []]);
});

test("a name with half a character is no new one at each look", async () => {
  const { as, put, parts, file } = await filled();
  const nora = await as("nora");
  const half = op({ uuid: LENA, name: "a\ud800" });
  put([half, op(tom)]);
  await parts.operators.look("survival");
  const before = nora.seen().length;
  for (let i = 0; i < 3; i++) await parts.operators.look("survival");
  expect([nora.seen().length, nora.seen().at(-1)]).toEqual([before, [LENA, "TinkerTom"]]);
  // The file belongs to the game.
  expect([await nora.deop("TinkerTom"), file()]).toEqual([DONE, [half]]);
});

test("while the server is off the file is written, and everything else in it stays as it was", async () => {
  const { as, put, file, log, game } = await filled();
  const nora = await as("nora");
  const others = [{ bypassesPlayerLimit: true, uuid: LENA, name: "@a", level: 1, more: { a: [1] } }, op(tom, 4)];
  put([others[0], op(fox), others[1]]);
  expect([await nora.deop("mossFOX"), file(), nora.seen().at(-1)]).toEqual([DONE, others, [LENA, "TinkerTom"]]);
  expect([await nora.deop("Mossfox"), await nora.deop("Nobody"), await nora.deop("@a"), file(), log()]).toEqual([DONE, DONE, DONE, others, ['nora {"player":"Mossfox"}']]);
  expect([await nora.deop(LENA), await nora.deop("TinkerTom"), file(), nora.seen().at(-1)]).toEqual([DONE, DONE, [], []]);
  expect([log().slice(1), game.ran]).toEqual([[`nora {"player":"${LENA}"}`, 'nora {"player":"TinkerTom"}'], []]);
});

test("while it runs the game does it, and the file says whether it did", async () => {
  const { as, put, start, game, log, file, rows } = await filled();
  put([op(fox), op(tom), op(lena)]);
  await start();
  const nora = await as("nora");
  expect([await nora.deop("mossfox"), game.ran.at(-1), nora.seen().at(-1)]).toEqual([DONE, "deop Mossfox", ["lena_baut", "TinkerTom"]]);
  // It ran, only the answer never came.
  game.mute = true;
  expect([await nora.deop("TinkerTom"), file(), log().length]).toEqual([DONE, [op(lena)], 2]);
  game.mute = false;
  game.deaf = true;
  expect([await nora.deop("lena_baut"), rows(), log().length]).toEqual([refused(503, "notTaken"), ["lena_baut"], 2]);
});

test("only who manages the server may, also after each wait", async () => {
  const { as, put, start, game, nameOf, db, log, file } = await filled();
  put([op(fox)]);
  await start();
  const [nora, carl, mira, jonas] = [await as("nora"), await as("carl"), await as("mira"), await as("jonas")];
  expect([await carl.deop("Mossfox"), await mira.deop("Mossfox"), await jonas.deop("Mossfox")]).toEqual(Array(3).fill(refused(403, "forbidden")));
  expect([await mira.deop("Mossfox", "creative"), await nora.deop("Mossfox", "old")]).toEqual(Array(2).fill(refused(404, "unknown")));
  const real = nameOf.getMockImplementation()!;
  nameOf.mockImplementation(async (id) => (db.exec("UPDATE roles SET role = 'moderator' WHERE server = 'survival' AND role = 'admin'"), real(id)));
  expect([await nora.deop("Mossfox"), game.ran.filter((one) => one.startsWith("deop")), file(), log()]).toEqual([refused(403, "forbidden"), [], [op(fox)], []]);
});

test("the name of today goes out: the one they play under, else the one Mojang knows", async () => {
  const { as, put, start, game, players, nameOf, parts, knows } = await filled();
  put([op({ uuid: TOM, name: "OldTom" }), op({ uuid: FOX, name: "OldFox" }), op({ uuid: NEW, name: ".Steve" })]);
  await start();
  const nora = await as("nora");
  players.set("newfox", { uuid: FOX, name: "NewFox" });
  // Paper can write this file late.
  knows([{ uuid: LENA, name: "NewFox" }]);
  parts.sessions.change(() => parts.control.plays("survival", [{ uuid: FOX, name: "NewFox" }]));
  expect([await nora.deop("OldFox"), game.ran.at(-1), nameOf.mock.calls.length]).toEqual([DONE, "deop NewFox", 0]);
  // Whoever had that name is out of the game's own list by now.
  knows([{ uuid: LENA, name: "TinkerTom", expiresOn: "2020-01-01 00:00:00 +0000" }]);
  expect([await nora.deop("OldTom"), game.ran.at(-1)]).toEqual([DONE, "deop TinkerTom"]);
  // Mojang knows no such player.
  game.cache.set(".steve", { uuid: NEW, name: ".Steve" });
  expect([await nora.deop(".Steve"), game.ran.at(-1), nora.seen().at(-1)]).toEqual([DONE, "deop .Steve", []]);
});

test("a name that is someone else's in the game is never sent, and one that is none neither", async () => {
  const { as, put, start, game, players, nameOf, knows, log, file } = await filled();
  const all = [op({ uuid: TOM, name: "OldTom" }), op(fox), op({ uuid: NEW, name: "MossFox" }), op({ uuid: LENA, name: "@a" })];
  put(all);
  await start();
  const nora = await as("nora");
  knows([{ uuid: FOX, name: "tinkertom" }, { uuid: TOM, name: "TinkerTom" }, { uuid: FOX, name: "OldTom" }]);
  players.delete("lena_baut");
  nameOf.mockImplementation(async (id) => {
    if (id === TOM) return "TinkerTom";
    throw new Refusal("mojangDown");
  });
  // TinkerTom is Mossfox's to the game, both names of OldTom. NEW and Mossfox have one name, and nobody says whose it is. @a is everyone.
  expect([await nora.deop("OldTom"), await nora.deop(NEW), await nora.deop("@a"), await nora.deop(LENA)]).toEqual([refused(503, "notTaken"), refused(503, "notTaken"), DONE, refused(503, "notTaken")]);
  expect([game.ran.filter((one) => one.startsWith("deop")), file(), log()]).toEqual([[], all, []]);
});

test.each([[4, true], [3, true], [2, false]])("someone else with level %i who was hit all the same gets it back: %s", async (level, back) => {
  const { as, put, start, game, log, said } = await filled();
  put([op(tom), op(fox, level)]);
  await start();
  const nora = await as("nora");
  // Only in its memory, the file does not say so yet.
  game.cache.set("tinkertom", { uuid: FOX, name: "TinkerTom" });
  expect([await nora.deop("TinkerTom"), log()]).toEqual([refused(503, "notTaken"), []]);
  expect(game.ran.filter((one) => /op /.test(one))).toEqual(["deop TinkerTom", ...(back ? ["op TinkerTom"] : [])]);
  expect([...game.operators.values()].map((one) => [one.uuid, one.level])).toEqual([[TOM, 3], ...(back ? [[FOX, 3]] : [])]);
  expect(said.filter((one) => one.startsWith("Operators"))).toEqual([expect.stringContaining(back ? "Specula gave it back, with level 3." : "Give it back with /op")]);
});

test("nothing begins while it starts or stops, without a line, or with a list nobody can read", async () => {
  const { as, put, db, log, opsPath, game } = await filled();
  put([op(fox)]);
  const nora = await as("nora");
  const stateIs = (state: string) => db.prepare("UPDATE servers SET state = ? WHERE id = 'survival'").run(state);
  const answers = [];
  for (const state of ["starting", "stopping", "online"]) answers.push((stateIs(state), await nora.deop("Mossfox")));
  stateIs("offline");
  put("[broken");
  answers.push(await nora.deop("Mossfox"));
  expect(answers).toEqual([refused(503, "busy"), refused(503, "busy"), refused(503, "noLine"), refused(503, "notTaken")]);
  expect([readFileSync(opsPath(), "utf8"), log(), game.ran]).toEqual(["[broken", [], []]);
  // Without the file nobody is one.
  rmSync(opsPath());
  expect([await nora.deop("Mossfox"), nora.seen().at(-1), log().length]).toEqual([DONE, [], 1]);
});

test("a server that stopped while Mojang was asked refuses, and the next try writes the file", async () => {
  const { as, put, start, nameOf, db, log, file } = await filled();
  put([op(fox)]);
  await start();
  const nora = await as("nora");
  nameOf.mockImplementationOnce(async () => (db.exec("UPDATE servers SET state = 'offline' WHERE id = 'survival'"), "Mossfox"));
  expect([await nora.deop("Mossfox"), file(), log()]).toEqual([refused(503, "busy"), [op(fox)], []]);
  expect([await nora.deop("Mossfox"), file(), log().length]).toEqual([DONE, [], 1]);
});

test("what someone writes between the read and the write stays, and a file that never rests ends in a refusal", async () => {
  const { as, put, file, log } = await filled();
  const nora = await as("nora");
  put([op(fox)]);
  meanwhile.push(() => put([op(fox), op(tom, 2)]));
  expect([await nora.deop("Mossfox"), file(), log().length]).toEqual([DONE, [op(tom, 2)], 1]);
  for (let i = 1; i <= 3; i++) meanwhile.push(() => put([op(tom, i), ...Array(i).fill(op(lena))]));
  expect([await nora.deop("TinkerTom"), (file() as object[])[0], log().length]).toEqual([refused(503, "busy"), op(tom, 3), 1]);
});

test("two at once make one entry, and whoever was faster in the game leaves none", async () => {
  const { as, put, start, game, log, rows } = await filled();
  const [nora, olivia] = [await as("nora"), await as("olivia")];
  put([op(fox), op(tom), op(lena)]);
  expect([await Promise.all([nora.deop("Mossfox"), olivia.deop("Mossfox")]), log().length]).toEqual([[DONE, DONE], 1]);
  await start();
  expect([await Promise.all([nora.deop("TinkerTom"), olivia.deop("TinkerTom")]), log().length]).toEqual([[DONE, DONE], 2]);
  game.before = () => {
    game.operators.clear();
    put([]);
  };
  expect([await nora.deop("lena_baut"), rows(), log().length]).toEqual([DONE, [], 2]);
});

test("one that waited too long is refused, and with plugins the game's own command is used", async () => {
  const { as, put, start, game } = await filled({ lists: { ...QUICK.lists, waits: 100 } });
  put([op(fox), op(tom)]);
  game.plugins = true;
  await start();
  const nora = await as("nora");
  game.deaf = true;
  expect(await Promise.all([nora.deop("Mossfox"), nora.deop("TinkerTom")])).toEqual([refused(503, "notTaken"), refused(503, "busy")]);
  game.deaf = false;
  expect([await nora.deop("TinkerTom"), game.ran.at(-1)]).toEqual([DONE, "minecraft:deop TinkerTom"]);
});

test("a start waits for the file that is being written", async () => {
  const { as, put, start, game } = await filled();
  const nora = await as("nora");
  put([op(fox)]);
  let go = () => {};
  const held = new Promise<void>((done) => (go = done));
  meanwhile.push(() => held);
  const deop = nora.deop("Mossfox");
  await expect.poll(() => meanwhile.length).toBe(0);
  const started = start();
  await new Promise((done) => setTimeout(done, 300));
  go();
  expect(await deop).toEqual(DONE);
  await started;
  expect(game.operators.size).toBe(0);
});

test("a server removed meanwhile gets no entry", async () => {
  const { as, put, start, game, db, log } = await filled();
  put([op(fox)]);
  await start();
  const nora = await as("nora");
  game.before = () => void db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
  expect([await nora.deop("Mossfox"), log()]).toEqual([DONE, []]);
});

test.each(["off", "on"])("two operators with one name, and two who take it from the first at once: the second one stays, server %s", async (power) => {
  const { as, put, start, game, log, rows, parts } = await filled();
  const [nora, olivia] = [await as("nora"), await as("olivia")];
  const other = { uuid: NEW, name: "mossfox" };
  put([op(fox), op(other), op(lena)]);
  if (power === "on") await start();
  await parts.operators.look("survival");
  game.cache.set("mossfox", fox);
  expect([await Promise.all([nora.deop("Mossfox"), olivia.deop("Mossfox")]), rows(), log().length]).toEqual([[DONE, DONE], ["lena_baut", "mossfox"], 1]);
  // Also by the id of one that shows by name.
  expect([await nora.deop(LENA), rows(), log().at(-1)]).toEqual([DONE, ["mossfox"], 'nora {"player":"lena_baut"}']);
});

test("with two who play under one name, one of them gone since, or a list only the game can read, nothing is sent", async () => {
  const { as, put, start, game, log, parts, knows } = await filled();
  const other = { uuid: NEW, name: "MossFox" };
  put([op(fox, 4), op(other, 4), op(tom)]);
  await start();
  const nora = await as("nora");
  parts.sessions.change(() => parts.control.plays("survival", [other, fox]));
  expect([await nora.deop("Mossfox"), await nora.deop(NEW)]).toEqual(Array(2).fill(refused(503, "notTaken")));
  // The one who is away came in last, so the game takes the name for them.
  knows([other]);
  game.cache.set("mossfox", other);
  parts.sessions.change(() => parts.control.plays("survival", [fox]));
  expect(await nora.deop(FOX)).toEqual(refused(503, "notTaken"));
  put(Array.from({ length: 10_001 }, (_, i) => op({ uuid: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, name: `p${i}` })));
  expect(await nora.deop("TinkerTom")).toEqual(refused(503, "notTaken"));
  expect([deops(game.ran), [...game.operators.values()].map(({ level }) => level), log()]).toEqual([[], [4, 4, 3], []]);
});

test("Minecraft 1.12 takes the name in its own list: that one goes out, and none that two have", async () => {
  const { as, put, start, game, db, log, file, parts, said } = await filled({ lists: { ...QUICK.lists, most: 3000 } });
  game.old = true;
  db.exec(OLD);
  const tomAsFox = op({ uuid: TOM, name: "Mossfox" });
  const twins = [op({ uuid: NEW, name: "Twin" }), op({ uuid: uuid(5), name: "twin" })];
  put([op({ uuid: FOX, name: "OldFox" }), tomAsFox, ...twins, op({ uuid: LENA, name: "OldLena" })]);
  await start();
  // What runs counts, not what the next start takes.
  db.exec("UPDATE servers SET version = '1.20.1' WHERE id = 'survival'");
  const nora = await as("nora");
  parts.sessions.change(() => parts.control.plays("survival", [fox]));
  expect([await nora.deop("OldFox"), deops(game.ran), file().slice(0, 3)]).toEqual([DONE, ["deop OldFox"], [tomAsFox, ...twins]]);
  expect([await nora.deop("Twin"), await nora.deop(NEW), deops(game.ran).length]).toEqual([refused(503, "notTaken"), refused(503, "notTaken"), 1]);
  // Someone wrote into the file, and the game knows nothing of it.
  put([tomAsFox, op(lena)]);
  const from = performance.now();
  expect([await nora.deop("lena_baut"), performance.now() - from < 1500, log().length]).toEqual([refused(503, "notTaken"), true, 1]);
  put([op({ uuid: LENA, name: "Mossfox" }), op(tom)]);
  expect([await nora.deop(LENA), deops(game.ran).slice(1)]).toEqual([refused(503, "notTaken"), ["deop lena_baut", "deop Mossfox"]]);
  expect(said.filter((one) => one.startsWith("Operators"))).toEqual([expect.stringMatching(/took Mossfox for someone else, so TinkerTom lost operator\. Give it back with \/op/)]);
});

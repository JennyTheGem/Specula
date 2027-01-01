import { closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, onTestFinished, test, vi } from "vitest";
import { Refusal } from "./http/errors.ts";
import { serverFiles } from "./serverFiles.ts";
import { filledApp } from "./testAccounts.ts";
import { pretend } from "./testHelper.ts";
import { readWhitelist } from "./playerLists.ts";
import { testFolder, testParts } from "./testParts.ts";
import { fakeRcon, rconPacket } from "./testRcon.ts";

/** What someone else does right before each of the next writes, after the file was read. */
const meanwhile = vi.hoisted(() => [] as (() => void)[]);
vi.mock(import("./playerLists.ts"), async (original) => {
  const real = await original();
  return { ...real, readWhitelist: vi.fn(real.readWhitelist), writeWhitelist: async (...given) => (meanwhile.shift()?.(), real.writeWhitelist(...given)) };
});

const uuid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const [FOX, TOM, LENA, NEW] = [1, 2, 3, 4].map(uuid);
const PUT = (name: string, server = "survival") => ["PUT", `/api/servers/${server}/whitelist/${encodeURIComponent(name)}`] as const;
const DELETE = (name: string, server = "survival") => ["DELETE", `/api/servers/${server}/whitelist/${encodeURIComponent(name)}`] as const;
const DONE = [204, ""];
const refused = (status: number, error: string) => [status, { error }];
const QUICK = { again: { first: 5, longest: 20 }, watch: { soon: 5, look: 20, players: 60_000, rules: 60_000, longest: 60_000 }, pause: 5, tries: 1, lists: { look: 20, broken: 60_000, most: 300, often: 20, waits: 2000 } };

/** The filled app with a Mojang that knows a few players, and a game that reads its file only for a reload. */
async function filled({ lists = QUICK.lists } = {}) {
  meanwhile.length = 0;
  const dataDir = testFolder();
  const pathOf = (server = "survival") => join(dataDir, "servers", server, "whitelist.json");
  const game = { names: [] as string[], deaf: false, mute: false, old: false, ran: [] as string[] };
  const list = () => (existsSync(pathOf()) ? (JSON.parse(readFileSync(pathOf(), "utf8")) as { name: string }[]) : []);
  const rcon = await fakeRcon({
    instead(socket, { id, type, text }) {
      if (type === 3) return void socket.write(rconPacket(id, 2, "")), true;
      if (!text.startsWith("whitelist")) return void socket.write(rconPacket(id, 0, "No")), true;
      game.ran.push(text);
      if (game.mute) return true;
      if (text === "whitelist reload" && !game.deaf) game.names = list().map(({ name }) => name);
      const { length } = game.names;
      // Minecraft 1.12 says it in other words.
      const old = `There are ${length} (out of 3 seen) whitelisted players:${game.names.join(", ").replace(/, ([^,]*)$/, " and $1")}`;
      const answer = text === "whitelist reload" ? "Reloaded the whitelist" : game.old ? old : length ? `There are ${length} whitelisted player(s): ${game.names.join(", ")}` : "There are no whitelisted players";
      return void socket.write(rconPacket(id, 0, answer)), true;
    },
  });
  onTestFinished(() => rcon.close());
  const players = new Map([["mossfox", { name: "Mossfox", uuid: FOX }], ["tinkertom", { name: "TinkerTom", uuid: TOM }], ["lena_baut", { name: "lena_baut", uuid: LENA }]]);
  const playerCalled = vi.fn(async (name: string) => {
    const player = players.get(name.toLowerCase());
    if (!player) throw new Refusal("noSuchPlayer");
    return player;
  });
  const docker = pretend({}, "127.0.0.1");
  const said: string[] = [];
  const given = { config: { dataDir }, mojang: { playerCalled }, docker: { ...QUICK, lists, helper: docker.helper, rconPort: rcon.port, say: (line: string) => void said.push(line) } };
  const all = await filledApp(given);
  const { parts } = all;
  const { db } = parts;
  db.exec("UPDATE servers SET port = 25570, loader = '0.20.1', installer = '2.0.1' WHERE id = 'survival'; INSERT INTO eula VALUES (1, 'x', 'olivia', 0)");
  for (const id of ["survival", "creative"]) await serverFiles(dataDir, id).create();
  onTestFinished(() => (parts.control.close(), parts.whitelist.close(), parts.live.close()));
  const stateIs = (state: string, id = "survival") => expect.poll(() => db.prepare("SELECT state FROM servers WHERE id = ?").pluck().get(id), { timeout: 4000 }).toBe(state);
  const owner = { name: "olivia" } as never;
  return {
    ...all, db, given, docker, rcon, game, players, playerCalled, said, pathOf, stateIs,
    as: async (name: string) => {
      const page = all.open();
      await page.signIn(name);
      const stream = await page.listen();
      const seen = (server = "survival") => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === server ? [event.server.whitelist] : [])).at(-1);
      return { ...page, seen };
    },
    start: async () => (parts.control.power("survival", "start", () => owner), await stateIs("online"), await parts.whitelist.look("survival")),
    stop: async () => (parts.control.power("survival", "stop", () => owner), await stateIs("offline")),
    file: (server?: string) => JSON.parse(readFileSync(pathOf(server), "utf8")) as { uuid: string; name: string }[],
    put: (entries: unknown, server?: string) => writeFileSync(pathOf(server), typeof entries === "string" ? entries : JSON.stringify(entries)),
    rows: () => db.prepare("SELECT server, uuid, name FROM whitelist ORDER BY rowid").raw().all(),
    log: () => db.prepare("SELECT kind, name, details FROM activity WHERE kind LIKE '%listed' ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")),
  };
}
const fox = { uuid: FOX, name: "Mossfox" };
const tom = { uuid: TOM, name: "TinkerTom" };
const lena = { uuid: LENA, name: "lena_baut" };

test("a player comes onto the list and off it: saved by id, in the file, read by the game, and shown to those with the right for players", async () => {
  const { as, start, file, rows, log, game, db, playerCalled, ids } = await filled();
  await start();
  const [mira, jonas] = [await as("mira"), await as("jonas")];
  expect(await mira.call(...PUT("mossFOX"))).toEqual(DONE);
  expect(await mira.call(...PUT("TinkerTom"))).toEqual(DONE);
  expect([file(), rows(), game.names]).toEqual([[tom, fox], [["survival", FOX, "Mossfox"], ["survival", TOM, "TinkerTom"]], ["TinkerTom", "Mossfox"]]);
  expect([mira.seen(), jonas.seen()]).toEqual([["TinkerTom", "Mossfox"], []]);
  expect(db.prepare("SELECT uuid FROM skins ORDER BY uuid").pluck().all()).toEqual([FOX, TOM]);
  // Already there: nobody is asked and nothing is sent.
  expect(playerCalled.mock.calls[0]).toEqual(["mossFOX", ids.mira]);
  const before = [playerCalled.mock.calls.length, log().length];
  game.ran.length = 0;
  expect(await mira.call(...PUT("MOSSFOX"))).toEqual(DONE);
  expect([playerCalled.mock.calls.length, log().length, game.ran]).toEqual([...before, []]);
  expect(await mira.call(...DELETE("mossfox"))).toEqual(DONE);
  expect([file(), game.names, mira.seen()]).toEqual([[tom], ["TinkerTom"], ["TinkerTom"]]);
  expect(await mira.call(...DELETE("mossfox"))).toEqual(DONE);
  expect(log()).toEqual(['listed mira {"player":"Mossfox"}', 'listed mira {"player":"TinkerTom"}', 'unlisted mira {"player":"Mossfox"}']);
  expect(new Set(game.ran)).toEqual(new Set(["whitelist reload", "whitelist list"]));
});

test("a server that is off only gets the file, one that starts reads it once it answers, one that stops refuses", async () => {
  const { as, start, stop, file, game, db, docker, parts, stateIs, rows } = await filled();
  const page = await as("mira");
  expect(await page.call(...PUT("Mossfox"))).toEqual(DONE);
  expect([file(), game.ran]).toEqual([[fox], []]);
  const go = docker.hold("join");
  parts.control.power("survival", "start", () => ({ name: "olivia" }) as never);
  await expect.poll(() => docker.asked.at(-1), { timeout: 3000 }).toBe("join survival");
  expect(await page.call(...PUT("TinkerTom"))).toEqual(DONE);
  expect([file().length, game.ran]).toEqual([2, []]);
  go();
  await stateIs("online");
  await expect.poll(() => game.names).toEqual(["TinkerTom", "Mossfox"]);
  expect(game.ran).toEqual(["whitelist reload"]);
  db.exec("UPDATE servers SET state = 'stopping' WHERE id = 'survival'");
  expect([await page.call(...PUT("lena_baut")), await page.call(...DELETE("Mossfox")), rows().length]).toEqual([refused(503, "busy"), refused(503, "busy"), 2]);
  db.exec("UPDATE servers SET state = 'online' WHERE id = 'survival'");
  await stop();
  await start();
  expect(file().length).toBe(2);
});

test("a server that does not do it leaves everything as before, with an honest answer and nothing in the log", async () => {
  const { as, start, file, rows, log, game, rcon } = await filled();
  await start();
  const page = await as("mira");
  await page.call(...PUT("Mossfox"));
  for (const how of ["deaf", "mute"] as const) {
    game[how] = true;
    expect([how, await page.call(...PUT("TinkerTom")), await page.call(...DELETE("Mossfox"))]).toEqual([how, refused(503, "notTaken"), refused(503, "notTaken")]);
    expect([file(), rows(), page.seen()]).toEqual([[fox], [["survival", FOX, "Mossfox"]], ["Mossfox"]]);
    game[how] = false;
    // A command that never got an answer blocks the line, until the game is there again.
    if (how === "mute") rcon.cut();
  }
  expect(log().length).toBe(1);
});

test("who stays after a refused removal keeps the place, also when another server took the row's number meanwhile", async () => {
  const { as, start, file, rows, game, put, parts } = await filled();
  await start();
  const page = await as("mira");
  await page.call(...PUT("Mossfox"));
  await page.call(...PUT("TinkerTom"));
  const before = [file(), rows(), page.seen()];
  game.deaf = true;
  expect(await page.call(...DELETE("Mossfox"))).toEqual(refused(503, "notTaken"));
  expect([file(), rows(), page.seen()]).toEqual(before);
  const gone = page.call(...DELETE("TinkerTom"));
  await expect.poll(rows).toHaveLength(1);
  put([{ uuid: LENA, name: "lena_baut" }], "creative");
  await parts.whitelist.look("creative");
  expect([await gone, new Set(rows().map((row) => (row as string[]).join()))]).toEqual([refused(503, "notTaken"), new Set([`survival,${FOX},Mossfox`, `survival,${TOM},TinkerTom`, `creative,${LENA},lena_baut`])]);
});

test("without a line nothing begins", async () => {
  const { as, start, rows, rcon } = await filled();
  await start();
  const page = await as("mira");
  await rcon.close();
  await expect.poll(async () => (await page.call(...PUT("TinkerTom")))[1]).toEqual({ error: "noLine" });
  expect(rows()).toEqual([]);
});

test("a name is no command and no path, and what Mojang says stays", async () => {
  const { as, rows, playerCalled } = await filled();
  const page = await as("mira");
  for (const name of ["@a", "ab", "x".repeat(17), "Moss fox", "a\nstop", "../x", "Mossfox;", ".Steve"]) expect([name, await page.call(...PUT(name))]).toEqual([name, refused(400, "invalid")]);
  expect(playerCalled).not.toHaveBeenCalled();
  expect(await page.call(...PUT("Nobody99"))).toEqual(refused(404, "noSuchPlayer"));
  playerCalled.mockRejectedValueOnce(new Refusal("wait", 900)).mockRejectedValueOnce(new Refusal("mojangDown"));
  expect([await page.call(...PUT("Mossfox")), await page.call(...PUT("Mossfox"))]).toEqual([[429, { error: "wait", waitFor: 900 }], refused(503, "mojangDown")]);
  expect([await page.call(...DELETE("@a")), await page.call(...DELETE("Nobody99")), rows()]).toEqual([DONE, DONE, []]);
  expect(playerCalled).toHaveBeenCalledTimes(3);
});

test("the right counts again after the lookup and after the wait, and only on this server", async () => {
  const { as, rows, db, playerCalled, parts, fill, start, game } = await filled();
  await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  const [mira, nora] = [await as("mira"), await as("nora")];
  expect([await nora.call(...PUT("Mossfox", "creative")), await nora.call(...DELETE("Mossfox", "creative")), await mira.call(...PUT("Mossfox", "creative")), await mira.call(...PUT("Mossfox", "old"))]).toEqual([...Array(2).fill(refused(403, "forbidden")), ...Array(2).fill(refused(404, "unknown"))]);
  expect(playerCalled).not.toHaveBeenCalled();
  playerCalled.mockImplementationOnce(async () => (db.exec("UPDATE roles SET role = 'helper' WHERE server = 'survival'"), fox));
  expect(await mira.call(...PUT("Mossfox"))).toEqual(refused(403, "forbidden"));
  db.exec("UPDATE roles SET role = 'moderator' WHERE server = 'survival'");
  await mira.call(...PUT("Mossfox"));
  await start();
  game.mute = true;
  const first = parts.whitelist.change("survival", () => ({ ...tom, done() {} })).catch(() => {});
  const removal = mira.call(...DELETE("Mossfox"));
  await expect.poll(rows).toHaveLength(2);
  db.exec("UPDATE roles SET role = 'helper' WHERE server = 'survival'");
  expect(await removal).toEqual(refused(403, "forbidden"));
  await first;
  expect(rows()).toEqual([["survival", FOX, "Mossfox"]]);
});

test("two changes at the same moment both count, and one that waited too long is refused", async () => {
  const { as, start, file, game, rows } = await filled();
  await start();
  const page = await as("mira");
  await page.call(...PUT("Mossfox"));
  expect(await Promise.all([page.call(...PUT("TinkerTom")), page.call(...DELETE("Mossfox")), page.call(...PUT("lena_baut")), page.call(...PUT("TinkerTom"))])).toEqual(Array(4).fill(DONE));
  expect([file().map(({ name }) => name).sort(), game.names.toSorted(), rows().length]).toEqual([["TinkerTom", "lena_baut"], ["TinkerTom", "lena_baut"], 2]);
  const late = await filled({ lists: { ...QUICK.lists, waits: 30 } });
  await late.start();
  late.game.mute = true;
  const mira = await late.as("mira");
  const both = [mira.call(...PUT("Mossfox")), mira.call(...PUT("TinkerTom"))];
  expect(await Promise.all(both)).toEqual([refused(503, "notTaken"), refused(503, "busy")]);
  // The lookup counts too: the page does not wait for ever.
  await late.stop();
  late.playerCalled.mockImplementationOnce(async () => (await new Promise((done) => setTimeout(done, 60)), tom));
  expect([await mira.call(...PUT("TinkerTom")), late.rows()]).toEqual([refused(503, "busy"), []]);
});

test("a new name for the same id is one entry, and a name that someone else has now removes the one who is meant", async () => {
  const { as, put, rows, file, players, parts } = await filled();
  put([{ uuid: FOX, name: "OldName" }]);
  await parts.whitelist.look("survival");
  const page = await as("mira");
  expect(await page.call(...PUT("Mossfox"))).toEqual(DONE);
  expect(rows()).toEqual([["survival", FOX, "Mossfox"]]);
  // Mossfox is called otherwise today and someone else took the name.
  players.set("mossfox", { name: "Mossfox", uuid: NEW });
  expect(await page.call(...DELETE("Mossfox"))).toEqual(DONE);
  expect([rows(), file()]).toEqual([[], []]);
  put([fox, { uuid: NEW, name: "mossfox" }]);
  await parts.whitelist.look("survival");
  expect(page.seen()).toEqual(["mossfox", FOX]);
  expect(await page.call(...DELETE(FOX))).toEqual(DONE);
  expect(rows()).toEqual([["survival", NEW, "mossfox"]]);
});

test("what operators did in the game is taken over without the log, before a change too", async () => {
  const { as, start, put, rows, log, parts, game, db } = await filled();
  await start();
  const page = await as("mira");
  await page.call(...PUT("Mossfox"));
  put([fox, tom]);
  await parts.whitelist.look("survival");
  expect([page.seen(), log().length, db.prepare("SELECT count(*) FROM skins").pluck().get()]).toEqual([["TinkerTom", "Mossfox"], 1, 2]);
  put([tom]);
  expect(await page.call(...PUT("lena_baut"))).toEqual(DONE);
  expect([rows(), game.names]).toEqual([[["survival", TOM, "TinkerTom"], ["survival", LENA, "lena_baut"]], ["lena_baut", "TinkerTom"]]);
  // Someone the page still shows, taken off in the game a moment ago.
  put([tom]);
  expect(await page.call(...PUT("lena_baut"))).toEqual(DONE);
  expect([rows().length, game.names]).toEqual([2, ["lena_baut", "TinkerTom"]]);
  // The last one, and the game says so too.
  put([]);
  game.names = [];
  await parts.whitelist.look("survival");
  expect([rows(), log().length]).toEqual([[], 3]);
});

test("Minecraft 1.12 answers in other words: the last one gone in the game is gone here too", async () => {
  const { as, start, put, rows, parts, game } = await filled();
  game.old = true;
  await start();
  const page = await as("mira");
  for (const name of ["Mossfox", "TinkerTom", "lena_baut"]) expect(await page.call(...PUT(name))).toEqual(DONE);
  expect(await page.call(...DELETE("Mossfox"))).toEqual(DONE);
  put([]);
  game.names = [];
  await parts.whitelist.look("survival");
  expect(rows()).toEqual([]);
});

test("another player behind the same size and time of the file is seen", async () => {
  const { put, rows, parts, pathOf } = await filled();
  const time = new Date(1_700_000_000_000);
  put([fox]);
  utimesSync(pathOf(), time, time);
  await parts.whitelist.look("survival");
  const { size } = statSync(pathOf());
  put([{ uuid: NEW, name: "Griefer" }]);
  utimesSync(pathOf(), time, time);
  expect(statSync(pathOf()).size).toBe(size);
  await parts.whitelist.look("survival");
  expect(rows()).toEqual([["survival", NEW, "Griefer"]]);
});

test("who is off the list leaves nothing behind for the faces, unless another list or an account has them", async () => {
  const { put, parts, db, ids } = await filled();
  db.prepare("UPDATE accounts SET minecraftName = 'lena_baut', minecraftUuid = ? WHERE id = ?").run(LENA, ids.adam);
  put([fox, tom, { uuid: LENA, name: "lena_baut" }]);
  put([tom], "creative");
  for (const id of ["survival", "creative"]) await parts.whitelist.look(id);
  put([{ uuid: NEW, name: "Griefer" }]);
  await parts.whitelist.look("survival");
  expect(db.prepare("SELECT uuid FROM skins ORDER BY uuid").pluck().all()).toEqual([TOM, LENA, NEW]);
});

test("a strange name that looks like two keeps nobody on the list", async () => {
  const { as, start, put, rows, parts } = await filled();
  await start();
  const page = await as("mira");
  put([{ uuid: NEW, name: "x, Mossfox" }, { uuid: LENA, name: "y and Mossfox " }, fox]);
  await parts.whitelist.look("survival");
  expect([await page.call(...DELETE("Mossfox")), rows().length]).toEqual([DONE, 2]);
  expect([await page.call(...PUT("Mossfox")), rows().length]).toEqual([DONE, 3]);
});

test("Undo brings back the one who was taken off, whoever has the name today, and only for a while", async () => {
  const { as, rows, players, playerCalled, put, parts, log } = await filled();
  const back = (name: string, server?: string) => [PUT(name, server)[0], `${PUT(name, server)[1]}?back=1`] as const;
  const page = await as("mira");
  await page.call(...PUT("Mossfox"));
  players.set("mossfox", { name: "Mossfox", uuid: NEW });
  await page.call(...DELETE("mossfox"));
  playerCalled.mockClear();
  expect([await (await as("jonas")).call(...back("Mossfox")), await page.call(...back("TinkerTom")), await page.call(...back("@a"))]).toEqual([refused(403, "forbidden"), refused(404, "unknown"), refused(400, "invalid")]);
  expect(await page.call(...back("MOSSFOX"))).toEqual(DONE);
  expect([rows(), log().length, playerCalled.mock.calls]).toEqual([[["survival", FOX, "Mossfox"]], 3, []]);
  // Typed again it is who has the name now.
  await page.call(...DELETE("Mossfox"));
  await page.call(...PUT("Mossfox"));
  expect(rows()).toEqual([["survival", NEW, "Mossfox"]]);
  put([tom]);
  await parts.whitelist.look("survival");
  await page.call(...DELETE("TinkerTom"));
  const now = performance.now();
  const later = vi.spyOn(performance, "now").mockImplementation(() => now + 601_000);
  expect(await page.call(...back("TinkerTom"))).toEqual(refused(404, "unknown"));
  later.mockRestore();
});

test("it looks by itself, and a start of Specula finds what happened meanwhile and lets the game read the file", async () => {
  const { start, put, rows, parts, given, game, db } = await filled();
  await start();
  void parts.whitelist.begin();
  put([fox]);
  await expect.poll(rows).toEqual([["survival", FOX, "Mossfox"]]);
  parts.whitelist.close();
  parts.control.close();
  put([tom]);
  game.names = [];
  const next = testParts({ ...given, db });
  onTestFinished(() => (next.control.close(), next.whitelist.close()));
  void next.whitelist.begin();
  void next.control.begin();
  await expect.poll(rows).toEqual([["survival", TOM, "TinkerTom"]]);
  await expect.poll(() => game.names, { timeout: 3000 }).toEqual(["TinkerTom"]);
});

test("a file that is missing, empty or broken takes nobody off, and is whole again before the next start", async () => {
  const { start, stop, put, rows, parts, file, pathOf, game } = await filled();
  put([fox, tom]);
  await parts.whitelist.look("survival");
  for (const wrong of [null, "", "[]", "{", '[{"uuid":7,"name":"x"}]', " ".repeat(1_000_001)]) {
    if (wrong === null) rmSync(pathOf());
    else put(wrong);
    await parts.whitelist.look("survival");
    expect([wrong?.slice(0, 30), rows().length]).toEqual([wrong?.slice(0, 30), 2]);
    await start();
    expect(file().length).toBe(2);
    // Emptied under a server that still has both.
    game.names = ["Mossfox", "TinkerTom"];
    put("[]");
    await parts.whitelist.look("survival");
    expect(rows().length).toBe(2);
    await stop();
  }
});

test("a start of Specula does not let a running game read a file that says nothing", async () => {
  const { start, put, rows, parts, given, game, db } = await filled();
  put([fox, tom]);
  await start();
  parts.whitelist.close();
  parts.control.close();
  game.names = ["Mossfox", "TinkerTom"];
  put("[]");
  game.ran.length = 0;
  const next = testParts({ ...given, db });
  onTestFinished(() => (next.control.close(), next.whitelist.close()));
  void next.whitelist.begin();
  void next.control.begin();
  await expect.poll(() => game.ran.length, { timeout: 3000 }).toBeGreaterThan(5);
  expect([new Set(game.ran), game.names, rows().length]).toEqual([new Set(["whitelist list"]), ["Mossfox", "TinkerTom"], 2]);
});

test("a database that fails once does not end the looks", async () => {
  const { put, rows, parts, db, said } = await filled();
  void parts.whitelist.begin();
  db.exec("ALTER TABLE servers RENAME TO away");
  await expect.poll(() => said.filter((line) => line.includes("all servers")).length).toBe(1);
  db.exec("ALTER TABLE away RENAME TO servers");
  put([fox]);
  await expect.poll(rows).toHaveLength(1);
});

test("what an operator did is taken over right before a start", async () => {
  const { start, put, rows, file, parts } = await filled();
  put([fox, tom]);
  await parts.whitelist.look("survival");
  put([tom]);
  await start();
  expect([rows(), file()]).toEqual([[["survival", TOM, "TinkerTom"]], [tom]]);
});

test("a name that is none stays in the file by its id, is shown by it and never gets into a command", async () => {
  const { as, start, put, file, game, rows, log } = await filled();
  const strange = { uuid: LENA, name: "@a\nstop" };
  put([strange, fox]);
  await start();
  const page = await as("mira");
  expect(page.seen()).toEqual(["Mossfox", LENA]);
  await page.call(...PUT("TinkerTom"));
  expect(file()).toContainEqual(strange);
  expect(await page.call(...DELETE(LENA))).toEqual(DONE);
  expect([file().length, rows().length, log().at(-1)]).toEqual([2, 2, `unlisted mira {"player":"${LENA}"}`]);
  expect(game.ran.every((command) => /^whitelist (reload|list)$/.test(command))).toBe(true);
});

test("a link in place of the file is not followed, and a folder there refuses without a trace", async () => {
  const { as, put, rows, log, pathOf, file, parts } = await filled();
  const page = await as("mira");
  const outside = join(pathOf(), "..", "..", "outside.json");
  writeFileSync(outside, JSON.stringify([tom]));
  // Windows lets only some accounts make one.
  const linked = (() => {
    try {
      return symlinkSync(outside, pathOf()), true;
    } catch {
      return false;
    }
  })();
  if (linked) {
    await parts.whitelist.look("survival");
    expect(rows()).toEqual([]);
    await page.call(...PUT("Mossfox"));
    expect([file(), JSON.parse(readFileSync(outside, "utf8"))]).toEqual([[fox], [tom]]);
    await page.call(...DELETE("Mossfox"));
  }
  rmSync(pathOf(), { force: true });
  mkdirSync(pathOf());
  const before = log().length;
  expect((await page.call(...PUT("Mossfox")))[0]).toBe(500);
  expect([rows(), log().length]).toEqual([[], before]);
  rmSync(pathOf(), { recursive: true });
  put(Array.from({ length: 10_000 }, (_, i) => ({ uuid: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, name: `p${i}` })));
  expect(await page.call(...PUT("Mossfox"))).toEqual(refused(409, "full"));
  expect([rows().length, file().length]).toEqual([10_000, 10_000]);
});

test("a server removed meanwhile gets nobody back", async () => {
  const { start, game, db, parts, rows, put, said } = await filled();
  put([fox, tom]);
  await start();
  game.mute = true;
  const change = parts.whitelist.change("survival", () => ({ uuid: FOX, name: null, done: () => expect.fail() }));
  const ended = expect(change).rejects.toThrow("notTaken");
  await expect.poll(rows).toHaveLength(1);
  db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'; DELETE FROM whitelist");
  await ended;
  expect([rows(), said.filter((line) => line.startsWith("Whitelist"))]).toEqual([[], []]);
});

test("what the game writes between the read and the write of a change stays, and the change comes on top", async () => {
  const { as, start, put, rows, file, game, log, pathOf } = await filled();
  put([fox]);
  await start();
  const page = await as("mira");
  const names = () => [file(), game.names].map((list) => list.map((one) => (typeof one === "string" ? one : one.name)).sort());
  meanwhile.push(() => put([fox, lena]));
  expect(await page.call(...PUT("TinkerTom"))).toEqual(DONE);
  expect([names(), rows().length, page.seen()?.length]).toEqual([Array(2).fill(["Mossfox", "TinkerTom", "lena_baut"]), 3, 3]);
  // Twice in a row, once someone comes and once someone goes.
  meanwhile.push(() => put([fox, tom]), () => put([fox, tom, { uuid: NEW, name: "Griefer" }]));
  expect(await page.call(...DELETE("Mossfox"))).toEqual(DONE);
  expect([names(), rows().length]).toEqual([Array(2).fill(["Griefer", "TinkerTom"]), 2]);
  expect(log()).toEqual(['listed mira {"player":"TinkerTom"}', 'unlisted mira {"player":"Mossfox"}']);
  // The file is gone in between: everyone is still in SQLite, with the change on top.
  meanwhile.push(() => rmSync(pathOf()));
  expect(await page.call(...PUT("lena_baut"))).toEqual(DONE);
  expect([names()[0], rows().length]).toEqual([["Griefer", "TinkerTom", "lena_baut"], 3]);
});

test("the same player changed in the game between the read and the write", async () => {
  const { as, put, rows, file, log } = await filled();
  const page = await as("mira");
  // Both put them on: there once, and it was not this change.
  meanwhile.push(() => put([tom]));
  expect([await page.call(...PUT("TinkerTom")), file(), rows(), log()]).toEqual([DONE, [tom], [["survival", TOM, "TinkerTom"]], []]);
  // Both take them off. Another one is there, so the file counts.
  put([tom, fox]);
  meanwhile.push(() => put([fox]));
  expect([await page.call(...DELETE("TinkerTom")), file(), rows(), log()]).toEqual([DONE, [fox], [["survival", FOX, "Mossfox"]], []]);
  // Under their old name: the change still comes on top.
  meanwhile.push(() => put([fox, { uuid: TOM, name: "OldTom" }]));
  expect([await page.call(...PUT("TinkerTom")), file(), rows().length, log().length]).toEqual([DONE, expect.arrayContaining([fox, tom]), 2, 1]);
});

test("a file that changes again and again ends in a refusal, with what the others wrote", async () => {
  const { as, put, rows, file, log, parts } = await filled();
  put([fox]);
  await parts.whitelist.look("survival");
  const page = await as("mira");
  let n = 0;
  meanwhile.push(...Array.from({ length: 9 }, () => () => put([fox, { uuid: LENA, name: `lena_${++n}` }])));
  expect(await page.call(...PUT("TinkerTom"))).toEqual(refused(503, "busy"));
  expect([n, file(), log()]).toEqual([3, [fox, { uuid: LENA, name: "lena_3" }], []]);
  expect(new Set(rows().map(String))).toEqual(new Set([`survival,${FOX},Mossfox`, `survival,${LENA},lena_3`]));
  expect(new Set(page.seen())).toEqual(new Set(["Mossfox", "lena_3"]));
});

test("a refused change takes back only its own file, never what the game wrote since", async () => {
  const { as, start, put, rows, file, game, log } = await filled();
  put([fox, tom]);
  await start();
  const page = await as("mira");
  Object.assign(game, { deaf: true, names: ["Mossfox", "TinkerTom"] });
  // Someone else came meanwhile, and the game never had the change.
  const nobody = () => {};
  meanwhile.push(nobody, () => put([fox, tom, lena]));
  expect(await page.call(...DELETE("Mossfox"))).toEqual(refused(503, "notTaken"));
  expect([file(), rows().length, log()]).toEqual([[fox, tom, lena], 3, []]);
  // The very same player, taken off in the game too: they stay off, so it did work.
  meanwhile.push(nobody, () => put([tom, lena]));
  expect(await page.call(...DELETE("Mossfox"))).toEqual(DONE);
  expect([file(), rows().length, log()]).toEqual([[tom, lena], 2, ['unlisted mira {"player":"Mossfox"}']]);
  // And put on by both, but under another name: what the game says is right.
  game.names = ["TinkerTom", "lena_baut"];
  meanwhile.push(nobody, () => put([tom, lena, { uuid: FOX, name: "OldFox" }]));
  expect(await page.call(...PUT("Mossfox"))).toEqual(refused(503, "notTaken"));
  expect([file().at(-1), rows().length, log().length]).toEqual([{ uuid: FOX, name: "OldFox" }, 3, 1]);
});

test("a list that comes back right before a start is not written over", async () => {
  const { start, put, rows, file, parts } = await filled();
  put([fox, tom]);
  await parts.whitelist.look("survival");
  put("{");
  meanwhile.push(() => put([tom, lena]));
  await start();
  expect([file(), rows().length]).toEqual([[tom, lena], 2]);
  expect(rows().map(String)).not.toContain(`survival,${FOX},Mossfox`);
});

const windows = process.platform === "win32";
(windows ? test : test.skip)(`a file that another program has for itself takes nobody off and is read at the next look${windows ? "" : " (skipped: only on Windows)"}`, async () => {
  const { put, rows, parts, pathOf } = await filled();
  put([fox, tom]);
  await parts.whitelist.look("survival");
  put([tom]);
  // UV_FS_O_EXLOCK: nobody else may open it.
  const lock = openSync(pathOf(), constants.O_RDWR | 0x10000000);
  try {
    void parts.whitelist.begin();
    vi.mocked(readWhitelist).mockClear();
    await expect.poll(() => vi.mocked(readWhitelist).mock.calls.length).toBeGreaterThan(0);
    await parts.whitelist.look("survival");
    expect(rows().length).toBe(2);
  } finally {
    closeSync(lock);
  }
  await expect.poll(rows).toEqual([["survival", TOM, "TinkerTom"]]);
});

test("a broken list is read once a minute, but at once when it changed, for a person and before a start", async () => {
  const { as, start, put, rows, file, parts, given, db } = await filled();
  put([fox]);
  await parts.whitelist.look("survival");
  put("{");
  const reads = () => vi.mocked(readWhitelist).mock.calls.length;
  vi.mocked(readWhitelist).mockClear();
  db.exec("UPDATE servers SET removedAt = 1 WHERE id <> 'survival'");
  void parts.whitelist.begin();
  await expect.poll(reads).toBe(1);
  await sleep(200);
  expect(reads()).toBe(1);
  // Still broken, but another one.
  put("{{");
  await expect.poll(reads).toBe(2);
  put([fox, tom]);
  await expect.poll(() => rows().length).toBe(2);
  put("{");
  await sleep(100);
  const before = reads();
  await sleep(100);
  expect(reads()).toBe(before);
  await parts.whitelist.look("survival");
  expect(reads()).toBe(before + 1);
  const page = await as("mira");
  expect(await page.call(...DELETE("Mossfox"))).toEqual(DONE);
  expect(file()).toEqual([tom]);
  put("{");
  await sleep(100);
  await start();
  expect(file()).toEqual([tom]);
  // After the minute it is read again.
  parts.whitelist.close();
  parts.control.close();
  put("{");
  const next = testParts({ ...given, db, docker: { ...given.docker, lists: { ...QUICK.lists, broken: 50 } } });
  onTestFinished(() => (next.control.close(), next.whitelist.close()));
  vi.mocked(readWhitelist).mockClear();
  void next.whitelist.begin();
  await expect.poll(reads).toBeGreaterThan(3);
});

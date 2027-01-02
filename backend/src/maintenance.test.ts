import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { standardMessage, type Maintenance } from "../../shared/maintenance.ts";
import type { LinkPlan } from "../../shared/joinLinks.ts";
import { Refusal } from "./http/errors.ts";
import { planOf } from "./maintenance.ts";
import { serverNow } from "./servers.ts";
import { browser } from "./testAccounts.ts";
import { filled as withGame, FOX, fox, lena, QUICK, tom, uuid } from "./testGame.ts";
import { testParts } from "./testParts.ts";

/** What happens right before each of the next writes of a whitelist. It can throw in place of the disk. */
const meanwhile = vi.hoisted(() => [] as (() => void)[]);
vi.mock(import("./playerLists.ts"), async (original) => {
  const real = await original();
  return { ...real, writeWhitelist: async (...given) => (meanwhile.shift()?.(), real.writeWhitelist(...given)) };
});
beforeEach(() => void (meanwhile.length = 0));

const AT = "/api/servers/survival/maintenance";
const DONE = [204, ""];
const refused = (status: number, error: string, more: object = {}) => [status, { error, ...more }];
const diskFull = () => {
  throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
};
const igel = { uuid: uuid(5), name: "Igelfrau" };
const PATIENT = { ...QUICK.lists, most: 4000, waits: 15_000 };

/** Mossfox and TinkerTom are on the whitelist, lena_baut is known to the server. open: it runs without a whitelist. */
async function filled({ open = false, lists = QUICK.lists } = {}) {
  const all = await withGame({ lists });
  const { db, parts, put, rows, game, players } = all;
  put([fox, tom]);
  await parts.whitelist.look("survival");
  db.prepare("INSERT INTO seenPlayers (server, uuid, name, firstSeen, lastSeen) VALUES ('survival', ?, ?, 0, 0)").run(lena.uuid, lena.name);
  players.set("igelfrau", igel);
  if (open) db.exec(`INSERT INTO settings VALUES ('survival', 'game', '{"whitelist":false}')`);
  const adam = await all.as("adam");
  return {
    ...all, adam,
    on: (changes: object = {}, by = adam) => by.call("PUT", AT, { kick: false, ...changes }),
    off: (by = adam) => by.call("DELETE", AT),
    plan: async () => (await adam.call("GET", AT))[1] as Maintenance,
    /** Who stands in the file, in SQLite, and who gets into the game. */
    lists: () => ({ file: all.file().map(({ name }) => name).sort(), saved: rows().map((row) => (row as string[])[2]).sort() }),
    inside: () => ["Mossfox", "TinkerTom", "lena_baut", "Igelfrau"].filter(game.letsIn),
    log: () => db.prepare("SELECT kind, name, details FROM activity WHERE kind LIKE 'maintenance%' OR kind = 'kicked' ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")),
    /** Specula ends and starts again, with the same database, files and game. */
    async again() {
      for (const part of [parts.whitelist, parts.control, parts.bans, parts.operators, parts.kicks]) part.close();
      const next = testParts({ ...all.given, db });
      onTestFinished(() => (next.control.close(), next.whitelist.close(), next.bans.close(), next.operators.close(), next.live.close()));
      await next.control.begin();
      void next.whitelist.begin();
      return next;
    },
    /** The server with this Minecraft file of operators. */
    operators: (...who: typeof fox[]) => (writeFileSync(all.opsPath(), JSON.stringify(who.map((one) => ({ ...one, level: 4, bypassesPlayerLimit: false })))), parts.operators.look("survival")),
    name: (account: "olivia" | "adam", { uuid, name } = igel) => void db.prepare("UPDATE accounts SET minecraftName = ?, minecraftUuid = ? WHERE name = ?").run(name, uuid, account),
  };
}
const REAL = { file: ["Mossfox", "TinkerTom"], saved: ["Mossfox", "TinkerTom"] };

test("turned on while the server is off, only the picked players and the admins get in after the start, and off while it is off the old list is back", async () => {
  const { on, off, start, stop, lists, inside, game, name, operators, log, docker, adam, stateIs, plan } = await filled();
  name("olivia");
  await operators({ uuid: uuid(6), name: "Waldkauz" });
  docker.asked.length = 0;
  expect(await on({ players: ["LENA_baut"], message: "  Back\nat six " })).toEqual(DONE);
  // It starts nothing and asks the game nothing.
  expect([lists(), game.ran, docker.asked]).toEqual([{ ...REAL, file: ["Igelfrau", "lena_baut"] }, [], []]);
  expect(await plan()).toEqual({ players: ["lena_baut"], message: "Back at six", always: { operators: true, admins: true }, operators: ["Waldkauz"], admins: ["Igelfrau"], language: "en" });
  await stateIs("offline");
  await start();
  expect([inside(), game.isOn]).toEqual([["lena_baut", "Igelfrau"], true]);
  await stop();
  expect([await off(), await off(), lists()]).toEqual([DONE, DONE, REAL]);
  await start();
  expect(inside()).toEqual(["Mossfox", "TinkerTom"]);
  // The plan stays for the next time.
  expect((await plan()).players).toEqual(["lena_baut"]);
  expect(log()).toEqual(['maintenanceOn adam {"kicked":0}', "maintenanceOff adam {}"]);
  expect(adam.seen()).toHaveLength(2);
});

test("on and off while it runs, without a moment in which the wrong ones get in", async () => {
  for (const open of [false, true]) {
    const { on, off, start, inside, game, lists } = await filled({ open });
    await start();
    expect([game.isOn, inside().length]).toEqual([!open, open ? 4 : 2]);
    game.ran.length = 0;
    expect([await on({ players: ["lena_baut"] }), inside(), lists().saved]).toEqual([DONE, ["lena_baut"], REAL.saved]);
    expect(game.ran).toEqual(["whitelist on", "whitelist reload", "whitelist list"]);
    game.ran.length = 0;
    expect([await off(), inside().length, lists()]).toEqual([DONE, open ? 4 : 2, REAL]);
    expect(game.ran).toEqual(["whitelist reload", "whitelist list", ...(open ? ["whitelist off"] : [])]);
  }
});

test("Minecraft 1.12 and a plugin with a whitelist command of its own", async () => {
  for (const kind of ["old", "plugins"] as const) {
    const { on, off, start, inside, game } = await filled({ open: true });
    game[kind] = true;
    await start();
    expect([await on({ players: ["lena_baut", "Igelfrau"] }), inside(), await off(), game.isOn]).toEqual([DONE, ["lena_baut", "Igelfrau"], DONE, false]);
  }
});

test("Specula starts again in between: on stays on, and off gives the old list back", async () => {
  const { on, start, lists, inside, game, again, db, parts } = await filled();
  await start();
  await on({ players: ["lena_baut"] });
  // Someone switched it off in the game meanwhile, and another list is in the file.
  const next = await (game.isOn = false, writeFileSync(parts.config.dataDir + "/servers/survival/whitelist.json", "[]"), again());
  await expect.poll(() => [game.isOn, inside()]).toEqual([true, ["lena_baut"]]);
  expect([lists().saved, serverNow(next, "survival").maintenance]).toEqual([REAL.saved, { since: expect.any(Number), always: { operators: true, admins: true } }]);
  await next.maintenance.end("survival", () => ({ id: "x", name: "adam" }) as never);
  expect([lists(), inside(), planOf(db, "survival").holds]).toEqual([REAL, ["Mossfox", "TinkerTom"], false]);
});

test("Specula ends between off and the write of the file: the next look and the next start write the real list back, and never take the guests for it", async () => {
  for (const how of ["look", "start"]) {
    const { on, off, lists, parts, db, start, inside } = await filled();
    await on({ players: ["lena_baut"] });
    // What is saved right before that write is all there is then.
    let then = {};
    meanwhile.push(() => void (then = planOf(db, "survival")));
    await off();
    expect(then).toMatchObject({ since: null, holds: true });
    await on();
    db.exec("UPDATE maintenance SET since = NULL");
    // And the disk is still full at the first look.
    meanwhile.push(diskFull);
    await parts.whitelist.look("survival");
    expect([how, lists()]).toEqual([how, { ...REAL, file: ["lena_baut"] }]);
    await (how === "look" ? parts.whitelist.look("survival") : start());
    expect([how, lists(), planOf(db, "survival").holds]).toEqual([how, REAL, false]);
    await start();
    expect(inside()).toEqual(["Mossfox", "TinkerTom"]);
  }
});

test("the same while the server runs without a whitelist: it is also switched off in the game again", async () => {
  const { on, lists, parts, db, start, inside, game, again } = await filled({ open: true });
  await start();
  await on({ players: ["lena_baut"] });
  db.exec("UPDATE maintenance SET since = NULL");
  // The game does nothing at first, so it stays open work.
  game.deaf = true;
  await parts.whitelist.look("survival");
  expect([lists(), planOf(db, "survival").holds]).toEqual([REAL, true]);
  game.deaf = false;
  await again();
  await expect.poll(() => [inside().length, planOf(db, "survival").holds]).toEqual([4, false]);
  expect(lists()).toEqual(REAL);
});

test("a write that fails leaves everything as before, when turning it on and when turning it off", async () => {
  for (const runs of [false, true]) {
    const { on, off, lists, parts, start, inside, log, plan, db } = await filled();
    if (runs) await start();
    meanwhile.push(diskFull);
    expect((await on({ players: ["lena_baut"] }))[0]).toBe(500);
    await parts.whitelist.look("survival");
    expect([lists(), planOf(db, "survival"), (await plan()).players, log()]).toEqual([REAL, { since: null, message: "", players: [], holds: false }, [], []]);
    await on({ players: ["lena_baut"] });
    meanwhile.push(diskFull);
    expect((await off())[0]).toBe(500);
    await parts.whitelist.look("survival");
    expect([lists(), planOf(db, "survival").since]).toEqual([{ ...REAL, file: ["lena_baut"] }, expect.any(Number)]);
    if (runs) expect(inside()).toEqual(["lena_baut"]);
    expect([await off(), lists()]).toEqual([DONE, REAL]);
  }
});

test("a game that does not do it is an honest no, and everything is as before", async () => {
  for (const how of ["deaf", "mute"] as const) {
    const { on, off, start, lists, game, inside, log, adam, parts, rcon } = await filled();
    await start();
    const well = async () => {
      // What never got an answer holds up the line until it breaks.
      if (how === "mute") rcon.cut();
      game[how] = false;
      await sleep(100);
      await expect.poll(() => parts.control.ownLine("survival")?.blocked).toBeNull();
      await parts.whitelist.look("survival");
    };
    game[how] = true;
    expect([how, await on({ players: ["lena_baut"] })]).toEqual([how, refused(503, "notTaken")]);
    expect([lists(), log()]).toEqual([REAL, []]);
    await well();
    expect(inside()).toEqual(["Mossfox", "TinkerTom"]);
    expect([how, await on({ players: ["lena_baut"] })]).toEqual([how, DONE]);
    game[how] = true;
    expect([how, await off()]).toEqual([how, refused(503, "notTaken")]);
    await well();
    expect([lists().saved, inside(), log()]).toEqual([REAL.saved, ["lena_baut"], ['maintenanceOn adam {"kicked":0}']]);
    expect((await adam.call("GET", AT))[0]).toBe(200);
  }
});

test("while it starts or stops nothing changes, and without a line neither", async () => {
  const { on, off, start, lists, db, parts, log } = await filled();
  for (const state of ["starting", "stopping"]) {
    db.prepare("UPDATE servers SET state = ?").run(state);
    expect([state, await on()]).toEqual([state, refused(503, "busy")]);
  }
  db.exec("UPDATE servers SET state = 'online'");
  expect(await on()).toEqual(refused(503, "noLine"));
  db.exec("UPDATE servers SET state = 'crashed'");
  expect(await on({ players: ["lena_baut"] })).toEqual(DONE);
  db.exec("UPDATE servers SET state = 'stopping'");
  expect([await off(), lists().file]).toEqual([refused(503, "busy"), ["lena_baut"]]);
  db.exec("UPDATE servers SET state = 'offline'");
  await start();
  const line = vi.spyOn(parts.control, "ownLine").mockReturnValue(null);
  expect([await off(), lists().file, log().length]).toEqual([refused(503, "noLine"), ["lena_baut"], 1]);
  line.mockRestore();
});

test("what was typed in the game right before it went on is kept, also between the read and the write", async () => {
  const { on, off, put, lists } = await filled();
  put([fox, tom, lena]);
  meanwhile.push(() => put([fox, tom, lena, igel]));
  expect(await on()).toEqual(DONE);
  expect(lists()).toEqual({ file: [], saved: ["Igelfrau", "Mossfox", "TinkerTom", "lena_baut"] });
  await off();
  expect(lists().file).toHaveLength(4);
});

test("what someone types in the game during maintenance does not count", async () => {
  const { on, off, put, lists, parts, start, inside, game } = await filled();
  await start();
  await on({ players: ["lena_baut"] });
  for (const typed of [[lena, igel], [], "{"]) {
    put(typed);
    if (Array.isArray(typed)) game.names = typed.map(({ name }) => name);
    await parts.whitelist.look("survival");
    expect([lists(), inside()]).toEqual([{ ...REAL, file: ["lena_baut"] }, ["lena_baut"]]);
  }
  await off();
  expect(lists()).toEqual(REAL);
});

test("changes of the whitelist meanwhile count afterwards, get nobody in, and wait for no game", async () => {
  const { on, off, start, adam, lists, inside, game, db, app } = await filled();
  const mira = browser(app);
  await mira.signIn("mira");
  await start();
  await on();
  const request = db.prepare("INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', ?, ?, 0)").run(lena.uuid, lena.name).lastInsertRowid;
  const plan: LinkPlan = { name: "", lasts: null, uses: null, direct: true, note: "off" };
  const { address } = (await adam.call("POST", "/api/servers/survival/links", plan))[1] as { address: string };
  // From here on no answer about the whitelist comes.
  game.ran.length = 0;
  game.mute = true;
  expect(await mira.call("POST", `/api/servers/survival/requests/${request}`, { accept: true })).toEqual(DONE);
  expect((await app.inject({ method: "POST", url: `/api/join/${address.split("/join/")[1]}`, headers: { host: "localhost:8080", origin: "http://localhost:8080", "x-specula": "1" }, payload: { name: "Igelfrau", note: "" } })).json()).toEqual({ answer: expect.any(String) });
  expect(await mira.call("DELETE", "/api/servers/survival/whitelist/TinkerTom")).toEqual(DONE);
  expect([game.ran, inside()]).toEqual([[], []]);
  game.mute = false;
  expect(await mira.call("PUT", "/api/servers/survival/bans/Mossfox", { reason: "", lasts: null, inDiscord: null })).toEqual(DONE);
  expect(await mira.call("PUT", "/api/servers/survival/whitelist/Mossfox")).toEqual(refused(409, "banned"));
  expect([lists(), inside()]).toEqual([{ file: [], saved: ["Igelfrau", "lena_baut"] }, []]);
  expect(await mira.call("PUT", "/api/servers/survival/whitelist/TinkerTom")).toEqual(DONE);
  await off();
  const after = ["Igelfrau", "TinkerTom", "lena_baut"];
  expect([lists(), inside().sort()]).toEqual([{ file: after, saved: after }, after]);
  expect(db.prepare("SELECT kind FROM activity WHERE kind IN ('accepted', 'joinedByLink', 'listed', 'unlisted') ORDER BY id").pluck().all()).toEqual(["accepted", "joinedByLink", "unlisted", "listed"]);
});

test("an empty whitelist, no guest at all, and 50 picked players", async () => {
  const { on, off, put, parts, lists, start, inside, db, file } = await filled();
  put([]);
  db.exec("DELETE FROM whitelist");
  await parts.whitelist.look("survival");
  expect([await on(), lists()]).toEqual([DONE, { file: [], saved: [] }]);
  await start();
  expect(inside()).toEqual([]);
  const many = Array.from({ length: 50 }, (_, i) => ({ uuid: `${10_000_000 + i}-0000-4000-8000-000000000000`, name: `Player_${i}` }));
  for (const { uuid, name } of many) db.prepare("INSERT INTO seenPlayers (server, uuid, name, firstSeen, lastSeen) VALUES ('survival', ?, ?, 0, 0)").run(uuid, name);
  expect([await on({ players: many.map(({ name }) => name) }), file()]).toEqual([DONE, many]);
  expect(await on({ players: [...many.map(({ name }) => name), "Mossfox"] })).toEqual(refused(400, "invalid"));
  expect([await off(), lists()]).toEqual([DONE, { file: [], saved: [] }]);
});

test("only who manages that server may, and the right counts again after Mojang and after the game", async () => {
  const { on, off, app, playerCalled, db, ids, lists, start, game, players } = await filled({ lists: PATIENT });
  db.exec(`INSERT INTO roles SELECT id, 'creative', 'admin' FROM accounts WHERE name = 'jonas'`);
  for (const [name, status] of [["mira", 403], ["jonas", 403]] as const) {
    const page = browser(app);
    await page.signIn(name);
    expect([name, (await page.call("GET", AT))[0], (await on({}, page as never))[0], (await off(page as never))[0]]).toEqual([name, status, status, status]);
  }
  db.prepare("UPDATE roles SET role = 'admin' WHERE account = ?").run(ids.mira);
  const mira = browser(app);
  await mira.signIn("mira");
  const lose = () => void db.prepare("UPDATE roles SET role = 'moderator' WHERE account = ?").run(ids.mira);
  const win = () => void db.prepare("UPDATE roles SET role = 'admin' WHERE account = ?").run(ids.mira);
  meanwhile.push(() => {});
  playerCalled.mockImplementationOnce(async () => (lose(), players.get("igelfrau")!));
  expect([await on({ players: ["Igelfrau"] }, mira as never), lists(), planOf(db, "survival").since]).toEqual([refused(403, "forbidden"), REAL, null]);
  // Nothing was even written.
  expect(meanwhile.splice(0)).toHaveLength(1);
  win();
  await start();
  meanwhile.push(lose);
  expect([await on({ players: ["lena_baut"] }, mira as never), lists(), game.names.length, planOf(db, "survival").since]).toEqual([refused(403, "forbidden"), REAL, 2, null]);
});

test("two at once end in one clear state", async () => {
  const { on, off, lists, adam, inside, start, db, log, parts } = await filled();
  await start();
  const by = () => ({ id: "x", name: "adam" }) as never;
  await Promise.all([parts.maintenance.start("survival", { players: [lena] }, false, by), parts.maintenance.end("survival", by)]);
  expect([lists(), inside(), planOf(db, "survival").holds]).toEqual([REAL, ["Mossfox", "TinkerTom"], false]);
  expect(await Promise.all([adam.call("PUT", "/api/servers/survival/whitelist/lena_baut"), on({ players: [] }), adam.call("DELETE", "/api/servers/survival/whitelist/Mossfox")])).toEqual([DONE, DONE, DONE]);
  expect([lists(), inside()]).toEqual([{ file: [], saved: ["TinkerTom", "lena_baut"] }, []]);
  await off();
  expect(inside()).toEqual(["TinkerTom", "lena_baut"]);
  expect(log()).toHaveLength(4);
});

test("an admin who loses the role, the account or the Minecraft name is gone from the file, and a setting counts at once", async () => {
  const { on, lists, name, db, ids, app, start } = await filled();
  name("adam");
  name("olivia", lena);
  await start();
  await on();
  expect(lists().file).toEqual(["Igelfrau", "lena_baut"]);
  const olivia = browser(app);
  await olivia.signIn("olivia");
  const always = (admins: boolean) => olivia.call("PATCH", "/api/servers/survival/settings", { maintenance: { admins } });
  for (const [admins, file] of [[false, []], [true, ["Igelfrau", "lena_baut"]]] as const) {
    expect((await always(admins))[0]).toBe(200);
    await expect.poll(() => lists().file).toEqual(file);
  }
  expect((await olivia.call("PUT", "/api/session/minecraftName", { name: null }))[1]).toBe(true);
  await expect.poll(() => lists().file).toEqual(["Igelfrau"]);
  expect(await olivia.call("PATCH", `/api/accounts/${ids.adam}`, { admin: false })).toEqual(DONE);
  await expect.poll(() => lists().file).toEqual([]);
  expect([lists().saved, db.prepare("SELECT count(*) FROM whitelist").pluck().get()]).toEqual([REAL.saved, 2]);
});

test("with kick everyone who may not join is out with the text, one entry says how many, and who cannot be kicked stays", async () => {
  const { on, start, game, log, operators, db, name, parts } = await filled();
  const owl = { uuid: uuid(6), name: "Waldkauz" };
  game.online = [fox, tom, lena, igel, owl];
  await operators(tom, owl);
  name("olivia", owl);
  await start();
  const kicks = () => game.ran.filter((one) => one.startsWith("kick")).sort();
  expect(await on({ players: ["lena_baut"] })).toEqual(DONE);
  expect([kicks(), game.online.length]).toEqual([[], 5]);
  // TinkerTom is operator and owl an admin.
  expect([await on({ message: "Back at six", kick: true }), kicks()]).toEqual([DONE, ["kick Igelfrau Back at six", "kick Mossfox Back at six"]]);
  db.exec(`INSERT OR REPLACE INTO settings VALUES ('survival', 'maintenance', '{"operators":false}')`);
  parts.bans.look("survival");
  game.ran.length = 0;
  game.before = () => void (game.deaf = true);
  expect([await on({ message: "", kick: true }), kicks(), game.online.map((one) => one.name)]).toEqual([DONE, [`kick TinkerTom ${standardMessage("en")}`], ["TinkerTom", "lena_baut", "Waldkauz"]]);
  expect(log()).toEqual(['maintenanceOn adam {"kicked":0}', 'maintenanceChanged adam {"kicked":2}', 'maintenanceChanged adam {"kicked":0}']);
  expect(planOf(db, "survival").since).not.toBeNull();
});

test("an operator who may not is thrown out when they join, not again within seconds, and who was there before stays", async () => {
  const { on, off, start, game, operators, log, db, parts } = await filled();
  db.exec(`INSERT INTO settings VALUES ('survival', 'maintenance', '{"operators":false}')`);
  await operators(fox, tom, lena);
  await start();
  // Came after the last list: still before maintenance.
  game.online = [fox];
  await on({ players: ["lena_baut"], message: "Later" });
  const kicks = () => game.ran.filter((one) => one.startsWith("kick"));
  const sees = (...who: typeof fox[]) => ((game.online = who), parts.sessions.change(() => parts.control.plays("survival", who)));
  // igel is no operator: the game's whitelist let them in, so someone wanted it.
  sees(fox, tom, lena, igel);
  await expect.poll(kicks).toEqual(["kick TinkerTom Later"]);
  await expect.poll(() => game.online.length).toBe(3);
  sees(fox, lena, igel);
  sees(fox, tom, lena, igel);
  await sleep(150);
  expect([kicks().length, log()]).toEqual([1, ['maintenanceOn adam {"kicked":0}']]);
  await off();
  sees();
  sees(tom);
  await sleep(150);
  expect(kicks()).toHaveLength(1);
});

const many = Array.from({ length: 12 }, (_, i) => ({ uuid: `${10_000_000 + i}-0000-4000-8000-000000000000`, name: `Player_${i}` }));
type All = Awaited<ReturnType<typeof filled>>;
const kicksOf = ({ game }: All) => game.ran.filter((one) => one.startsWith("kick"));
/** What the game says about who plays. */
const sees = ({ game, parts }: All, ...who: typeof fox[]) => ((game.online = who), parts.sessions.change(() => parts.control.plays("survival", who)));

test("the kicks stop when someone ends maintenance or picks the rest, and the entry is there from the start with the right number", async () => {
  for (const how of ["off", "picked"]) {
    const all = await filled({ lists: PATIENT });
    const { on, off, start, game, log } = all;
    game.online = [...many];
    await start();
    game.slow = 30;
    const going = on({ kick: true });
    await expect.poll(() => kicksOf(all).length).toBeGreaterThan(0);
    expect(log()).toEqual([expect.stringMatching(/^maintenanceOn adam /)]);
    expect(await (how === "off" ? off() : on({ players: many.map(({ name }) => name) }))).toEqual(DONE);
    const then = kicksOf(all).length;
    expect([await going, kicksOf(all).length]).toEqual([DONE, then]);
    expect([then < many.length, game.online.length]).toEqual([true, many.length - then]);
    expect([how, log()]).toEqual([how, [`maintenanceOn adam {"kicked":${then}}`, how === "off" ? "maintenanceOff adam {}" : 'maintenanceChanged adam {"kicked":0}']]);
  }
});

test("a call that only kicks writes one entry with how many", async () => {
  const { on, start, game, log } = await filled();
  game.online = [fox, tom, lena];
  await start();
  await on({ players: ["lena_baut"] });
  expect([await on({ kick: true }), await on({ kick: true }), game.online]).toEqual([DONE, DONE, [lena]]);
  expect(log()).toEqual(['maintenanceOn adam {"kicked":0}', 'maintenanceChanged adam {"kicked":2}']);
});

test("who joins right before it closes is thrown out and counted too, also an operator", async () => {
  const { on, start, game, log, db, operators } = await filled({ open: true });
  db.exec(`INSERT INTO settings VALUES ('survival', 'maintenance', '{"operators":false}')`);
  await operators(tom);
  game.online = [fox];
  await start();
  meanwhile.push(() => void (game.online = [fox, igel, tom]));
  expect([await on({ kick: true }), game.online, log()]).toEqual([DONE, [], ['maintenanceOn adam {"kicked":3}']]);
});

test("an operator who came during it and may not any more stays until they leave", async () => {
  for (const how of ["plan", "setting", "role"]) {
    const all = await filled();
    const { on, start, operators, db, app, name, ids, game } = all;
    const operatorsOff = () => db.exec(`INSERT INTO settings VALUES ('survival', 'maintenance', '{"operators":false}')`);
    if (how !== "setting") operatorsOff();
    if (how === "role") name("adam", tom);
    await operators(tom);
    await start();
    await on({ players: how === "plan" ? ["TinkerTom"] : [] });
    await sleep(10);
    // For the setting no list of players has them yet.
    if (how === "setting") game.online = [tom];
    else sees(all, tom);
    const olivia = browser(app);
    await olivia.signIn("olivia");
    if (how === "plan") expect(await on({ players: [] })).toEqual(DONE);
    if (how === "setting") expect((await olivia.call("PATCH", "/api/servers/survival/settings", { maintenance: { operators: false } }))[0]).toBe(200);
    if (how === "role") expect(await olivia.call("PATCH", `/api/accounts/${ids.adam}`, { admin: false })).toEqual(DONE);
    await sleep(10);
    sees(all, tom);
    await sleep(150);
    expect([how, kicksOf(all)]).toEqual([how, []]);
    // Once they left they cannot come back.
    sees(all);
    sees(all, tom);
    await expect.poll(() => kicksOf(all).length).toBe(1);
  }
});

test("when the line comes back the whitelist is switched on once more", async () => {
  const { on, start, game, rcon, inside } = await filled();
  await start();
  expect(await on({ players: ["lena_baut"] })).toEqual(DONE);
  game.isOn = false;
  rcon.cut();
  await expect.poll(() => [game.isOn, inside()]).toEqual([true, ["lena_baut"]]);
});

test("a server without a whitelist is closed again when turning it off fails at the very end, also with the same list", async () => {
  for (const how of ["slow", "right"]) {
    const { off, start, on, put, db, parts, game, inside } = await filled({ open: true });
    put([]);
    db.exec("DELETE FROM whitelist");
    await start();
    expect([await on(), inside()]).toEqual([DONE, []]);
    game.ran.length = 0;
    // Only `whitelist off` runs too late.
    if (how === "slow") Object.defineProperty(game, "slow", { get: () => (game.ran.at(-1) === "whitelist list" && !game.ran.includes("whitelist off") ? 500 : 0) });
    const by = () => {
      if (!game.isOn) throw new Refusal("forbidden");
      return { id: "x", name: "adam" } as never;
    };
    if (how === "slow") expect(await off()).toEqual(refused(503, "notTaken"));
    else await expect(parts.maintenance.end("survival", by)).rejects.toMatchObject({ code: "forbidden" });
    await expect.poll(() => game.ran.includes("whitelist off"), { timeout: 3000 }).toBe(true);
    await sleep(100);
    await parts.whitelist.look("survival");
    expect([how, game.ran.includes("whitelist off"), planOf(db, "survival").since !== null, game.isOn, inside()]).toEqual([how, true, true, true, []]);
  }
});

test("it answers before the page gives up, and begins nothing it could not end by then", async () => {
  const all = await filled({ lists: { ...QUICK.lists, waits: 900 } });
  const { on, start, game, parts, log } = all;
  game.online = [...many, ...many.map(({ uuid, name }) => ({ uuid: uuid.replace(/^1/, "2"), name: `Other_${name}` }))];
  await start();
  game.slow = 60;
  const came = performance.now();
  expect(await on({ kick: true })).toEqual(DONE);
  // What the 30 seconds are here, and a little for the computer.
  expect(performance.now() - came).toBeLessThan(900 + 2.5 * 300 + 300);
  expect([game.online.length > 0, log()]).toEqual([true, [`maintenanceOn adam {"kicked":${24 - game.online.length}}`]]);
  game.slow = 0;
  // Its turn came so late that the slowest game would take too long.
  await expect(parts.maintenance.end("survival", () => ({ id: "x", name: "adam" }) as never, parts.steady() - 600)).rejects.toMatchObject({ code: "busy" });
});

test("a known name that leaves the lists while another one is looked up is still known", async () => {
  const { on, playerCalled, app, plan } = await filled({ lists: { ...QUICK.lists, waits: 10_000 } });
  const mira = browser(app);
  await mira.signIn("mira");
  playerCalled.mockImplementationOnce(async () => (await mira.call("DELETE", "/api/servers/survival/whitelist/TinkerTom"), igel));
  expect([await on({ players: ["TinkerTom", "Igelfrau"] }), (await plan()).players]).toEqual([DONE, ["TinkerTom", "Igelfrau"]]);
});

test("who is known costs no lookup, a name that nobody has is named and nothing is saved", async () => {
  const { on, plan, playerCalled, players, db, ids } = await filled();
  expect(await on({ players: ["mossfox", "Lena_Baut", "TinkerTom", "MOSSFOX"] })).toEqual(DONE);
  expect([playerCalled.mock.calls, (await plan()).players]).toEqual([[], ["Mossfox", "lena_baut", "TinkerTom"]]);
  const before = planOf(db, "survival");
  expect(await on({ players: ["Mossfox", "Igelfrau", "Nobody99"], message: "x" })).toEqual(refused(404, "noSuchPlayer", { player: "Nobody99" }));
  expect([planOf(db, "survival"), playerCalled.mock.calls[0]]).toEqual([before, ["Igelfrau", ids.adam]]);
  // What was found is known for the next try, or more than 10 new names could never be saved.
  playerCalled.mockClear();
  playerCalled.mockRejectedValue(new Refusal("wait", 4000));
  expect(await on({ players: ["Igelfrau"] })).toEqual(DONE);
  expect(await on({ players: ["Igelfrau", "Someone_1"] })).toEqual(refused(429, "wait", { waitFor: 4000 }));
  expect((await plan()).players).toEqual(["Igelfrau"]);
  // Known by another name since: the picked one stays, and the old name is not theirs any more.
  db.prepare("INSERT INTO seenPlayers (server, uuid, name, firstSeen, lastSeen) VALUES ('survival', ?, 'NewFox', 0, 0)").run(FOX);
  playerCalled.mockClear();
  playerCalled.mockResolvedValue({ uuid: uuid(7), name: "Mossfox" });
  expect([await on({ players: ["Mossfox", "newfox"] }), planOf(db, "survival").players]).toEqual([DONE, [{ uuid: uuid(7), name: "Mossfox" }, { uuid: FOX, name: "NewFox" }]]);
  expect(players.size).toBe(4);
});

test("only the right fields and texts, and a banned player in the plan is no error", async () => {
  const { on, adam, db, plan } = await filled();
  for (const wrong of [{ players: "Mossfox" }, { players: ["@a"] }, { players: [7] }, { players: ["a b"] }, { message: 7 }, { kick: "true" }, { always: {} }, { since: 1 }, { holds: false }]) expect([wrong, await on(wrong)]).toEqual([wrong, refused(400, "invalid")]);
  expect((await adam.call("PUT", AT, {}))[0]).toBe(400);
  expect(planOf(db, "survival").since).toBeNull();
  expect([await on({ message: "x".repeat(300) }), (await plan()).message.length]).toEqual([DONE, 200]);
  db.prepare("INSERT INTO bans (server, uuid, name, source, created) VALUES ('survival', ?, 'Mossfox', 'Rcon', 0)").run(FOX);
  expect([await on({ players: ["Mossfox"] }), (await plan()).players]).toEqual([DONE, ["Mossfox"]]);
});

test("the pages hear when it starts, ends and who always joins, and who manages it that the plan changed", async () => {
  const { on, off, adam, as, app, log } = await filled();
  const mira = await as("mira");
  const heard = async (page: typeof adam) => {
    const stream = await page.listen();
    let from = stream.heard().length;
    return () => {
      const all = stream.heard().slice(from);
      from += all.length;
      return all.flatMap((event): unknown[] => (event.type === "server" && event.server.id === "survival" ? [event.server.maintenance?.always ?? null] : event.type === "settings" ? ["settings"] : []));
    };
  };
  const [manager, other] = [await heard(adam), await heard(mira)];
  const both = { operators: true, admins: true };
  await on({ players: ["lena_baut"] });
  expect([manager(), other()]).toEqual([[both, "settings"], [both]]);
  await on({ players: ["lena_baut"] });
  expect([manager(), log().length]).toEqual([[], 1]);
  await on({ message: "Later" });
  expect([manager(), other(), log().at(-1)]).toEqual([["settings"], [], 'maintenanceChanged adam {"kicked":0}']);
  const olivia = browser(app);
  await olivia.signIn("olivia");
  await olivia.call("PATCH", "/api/servers/survival/settings", { maintenance: { operators: false } });
  expect([manager(), other()]).toEqual([["settings", { ...both, operators: false }], [{ ...both, operators: false }]]);
  await off();
  expect([manager(), other()]).toEqual([[null], [null]]);
});

test("a folder in place of the file refuses, and the plan is as before", async () => {
  const { on, pathOf, db, lists, parts, log } = await filled();
  rmSync(pathOf());
  mkdirSync(pathOf());
  expect((await on())[0]).toBeGreaterThanOrEqual(500);
  expect([planOf(db, "survival").since, log()]).toEqual([null, []]);
  rmSync(pathOf(), { recursive: true });
  await parts.whitelist.look("survival");
  expect(lists()).toEqual(REAL);
});

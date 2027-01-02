import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { messagesNow } from "./bot/messages.ts";
import { Refusal } from "./http/errors.ts";
import { hashOf, nameProblem } from "./joinLinks.ts";
import { readBans } from "./playerLists.ts";
import { serverFiles } from "./serverFiles.ts";
import { filledApp } from "./testAccounts.ts";
import { FOX, fox, LENA, lena, NEW, QUICK, TOM, tom, uuid } from "./testGame.ts";
import { pretend } from "./testHelper.ts";
import { testFolder, testParts } from "./testParts.ts";
import { fakeRcon, rconPacket } from "./testRcon.ts";
import { notePlayers } from "./whoPlays.ts";

/** What someone else does right before each of the next writes, after the file was read. */
const meanwhile = vi.hoisted(() => [] as (() => void)[]);
vi.mock(import("./playerLists.ts"), async (original) => {
  const real = await original();
  return { ...real, readBans: vi.fn(real.readBans), writeBans: async (...given) => (meanwhile.shift()?.(), real.writeBans(...given)) };
});

const HOUR = 3_600_000;
const DONE = [204, ""];
const refused = (status: number, error: string) => [status, { error }];
const LISTS = QUICK.lists;
type Entry = { uuid: string; name: string; created?: string; source?: string; expires?: string; reason?: string };

/** The game as it is: it reads its list only when it starts, finds a player by name in its own cache and then at Mojang, and writes the whole file before it answers. */
async function filled({ lists = LISTS } = {}) {
  meanwhile.length = 0;
  const dataDir = testFolder();
  const pathOf = (file = "banned-players.json", server = "survival") => join(dataDir, "servers", server, file);
  const players = new Map([fox, tom, lena].map((one) => [one.name.toLowerCase(), one]));
  let second = Date.UTC(2027, 0, 1);
  const stamp = () => `${new Date((second += 1000)).toISOString().slice(0, 19).replace("T", " ")} +0000`;
  const game = {
    list: new Map<string, Entry>(), listed: [] as string[], cache: new Map<string, { uuid: string; name: string }>(), ran: [] as string[], left: [] as string[], broke: false,
    /** deaf: does nothing. mute: does it, never answers. dead: neither. */
    how: "fine" as "fine" | "deaf" | "mute" | "dead", deafTo: null as RegExp | null,
    /** What the game notes for a command of Specula, whether a plugin takes over what has no minecraft: in front, and what happens right before one. */
    source: "Rcon", plugins: false, before: null as (() => void) | null,
    /** What it says to the next ones in place of doing them, and what happens right before a list. */
    lost: [] as string[], listing: null as (() => void) | null,
    load() {
      try {
        game.list = new Map(existsSync(pathOf()) ? (JSON.parse(readFileSync(pathOf(), "utf8") || "[]") as Entry[]).map((one) => [one.uuid, one]) : []);
      } catch {
        game.broke = true;
      }
    },
    run(text: string, source?: string): string {
      const [, command, name, reason] = /^(\S+)(?: (\S+)(?: (.*))?)?$/s.exec(text)!;
      const save = () => writeFileSync(pathOf(), JSON.stringify([...game.list.values()]));
      if (command === "list") return "There are 0 of a max of 20 players online: ";
      if (text === "banlist players") return game.list.size ? `There are ${game.list.size} ban(s):${[...game.list.values()].map((one) => `${one.name} was banned by ${one.source}: ${one.reason}`).join("")}` : "There are no bans";
      if (text === "whitelist reload") return (game.listed = JSON.parse(readFileSync(pathOf("whitelist.json"), "utf8")).map((one: Entry) => one.name)), "Reloaded the whitelist";
      if (text === "whitelist list") return game.listed.length ? `There are ${game.listed.length} whitelisted player(s): ${game.listed.join(", ")}` : "There are no whitelisted players";
      if (command !== "ban" && command !== "pardon") return "Unknown command";
      const player = game.cache.get(name.toLowerCase()) ?? players.get(name.toLowerCase());
      if (!player) return "That player does not exist";
      game.cache.set(name.toLowerCase(), player);
      if (command === "pardon") return game.list.delete(player.uuid) ? (save(), `Unbanned ${player.name}`) : "Nothing changed. The player isn't banned";
      if (game.list.has(player.uuid)) return "Nothing changed. The player is already banned";
      game.list.set(player.uuid, { ...player, created: stamp(), source: source ?? game.source, expires: "forever", ...(reason !== undefined && { reason }) });
      game.left.push(player.uuid);
      save();
      return `Banned ${player.name}: ${reason ?? "Banned by an operator."}`;
    },
  };
  const rcon = await fakeRcon({
    instead(socket, { id, type, text }) {
      if (type === 3) return void socket.write(rconPacket(id, 2, "")), true;
      const own = game.plugins ? text.replace(/^minecraft:/, "") : text;
      if (game.plugins && own === text) return void socket.write(rconPacket(id, 0, "The plugin did it")), true;
      if (/^(ban|pardon)/.test(own)) {
        game.ran.push(text);
        game.before?.();
      }
      if (own === "list") game.listing?.();
      const lost = /^(ban|pardon) /.test(own) ? game.lost.shift() : undefined;
      const deaf = game.how === "deaf" || game.how === "dead" || game.deafTo?.test(own);
      const answer = deaf && /^(ban|pardon|whitelist) /.test(own) ? "No" : (lost ?? game.run(own));
      if (game.how === "fine" || game.how === "deaf") socket.write(rconPacket(id, 0, answer));
      return true;
    },
  });
  onTestFinished(() => rcon.close());
  const playerCalled = vi.fn(async (name: string) => {
    const player = players.get(name.toLowerCase());
    if (!player) throw new Refusal("noSuchPlayer");
    return player;
  });
  const nameOf = vi.fn(async (id: string) => {
    const player = [...players.values()].find((one) => one.uuid === id);
    if (!player) throw new Refusal("noSuchPlayer");
    return player.name;
  });
  const docker = pretend({}, "127.0.0.1");
  const helper = { ...docker.helper, start: async (id: string) => (game.load(), await docker.helper.start(id)) };
  const said: string[] = [];
  const time = { ahead: 0, passed: 0 };
  const given = { config: { dataDir }, mojang: { playerCalled, nameOf }, clock: () => Date.now() + time.ahead, steady: () => performance.now() + time.passed, docker: { ...QUICK, lists, helper, rconPort: rcon.port, say: (line: string) => void said.push(line) } };
  const all = await filledApp(given);
  const { parts } = all;
  const { db } = parts;
  db.exec("UPDATE servers SET port = 25570, loader = '0.20.1', installer = '2.0.1' WHERE id = 'survival'; INSERT INTO eula VALUES (1, 'x', 'olivia', 0)");
  for (const id of ["survival", "creative"]) await serverFiles(dataDir, id).create();
  onTestFinished(() => (parts.control.close(), parts.whitelist.close(), parts.bans.close(), parts.operators.close(), parts.live.close()));
  const stateIs = (state: string) => expect.poll(() => db.prepare("SELECT state FROM servers WHERE id = 'survival'").pluck().get(), { timeout: 4000 }).toBe(state);
  const owner = { name: "olivia" } as never;
  return {
    ...all, db, given, docker, rcon, game, players, playerCalled, nameOf, said, pathOf, stateIs, time,
    as: async (name: string) => {
      const page = all.open();
      await page.signIn(name);
      const stream = await page.listen();
      const seen = () => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === "survival" ? [event.server] : [])).at(-1)!;
      const ban = (player: string, { server = "survival", ...body }: { server?: string; reason?: unknown; lasts?: unknown; inDiscord?: unknown } = {}) => page.call("PUT", `/api/servers/${server}/bans/${encodeURIComponent(player)}`, { reason: "", lasts: null, inDiscord: null, ...body });
      const unban = (player: string, server = "survival") => page.call("DELETE", `/api/servers/${server}/bans/${encodeURIComponent(player)}`);
      return { ...page, seen, ban, unban, stream, banned: () => seen().banned.map((one) => one.player) };
    },
    go: () => parts.control.power("survival", "start", () => owner),
    start: async () => (parts.control.power("survival", "start", () => owner), await stateIs("online"), await parts.bans.look("survival"), await parts.whitelist.look("survival")),
    stop: async () => (parts.control.power("survival", "stop", () => owner), await stateIs("offline")),
    file: () => JSON.parse(readFileSync(pathOf(), "utf8")) as Entry[],
    put: (entries: unknown, file?: string) => writeFileSync(pathOf(file), typeof entries === "string" ? entries : JSON.stringify(entries)),
    plays: (who: { uuid: string; name: string }[], server = "survival", at = Date.now()) => void notePlayers(db, server, who, at, () => {}),
    rows: () => db.prepare("SELECT name FROM bans ORDER BY name").pluck().all(),
    tries: () => db.prepare("SELECT count(*) FROM banTries").pluck().get(),
    log: () => db.prepare("SELECT kind, name, details FROM activity WHERE kind IN ('banned', 'unbanned', 'banEnded', 'unlisted') ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")),
    /** Specula ends and starts again. */
    again: () => {
      for (const part of [parts.control, parts.whitelist, parts.bans]) part.close();
      const next = testParts({ ...given, db });
      onTestFinished(() => (next.control.close(), next.whitelist.close(), next.bans.close()));
      void next.bans.begin();
      void next.control.begin();
      return next;
    },
  };
}
const player = (i: number) => ({ uuid: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, name: `player_${i}` });
const op = (player: { uuid: string; name: string }, reason = "by hand", more: Partial<Entry> = {}) => ({ ...player, created: "2026-12-01 10:00:00 +0100", source: "Server", expires: "forever", reason, ...more });

test("a ban that stays: in the game, in the list, off the whitelist, the request closed and in the log, and then lifted again", async () => {
  const { as, start, put, file, game, rows, log, db, parts, tries } = await filled();
  put([fox, tom], "whitelist.json");
  await start();
  db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', ?, 'Mossfox', '1', 'mo.ss', 0), ('survival', ?, 'lena_baut', '2', 'le.na', 0), ('creative', ?, 'Mossfox', '1', 'mo.ss', 0)").run(FOX, LENA, FOX);
  const [mira, jonas] = [await as("mira"), await as("jonas")];
  const before = mira.stream.heard().length;
  expect(await mira.ban("mossFOX", { reason: " griefed\n@a see https://x.org/secret " })).toEqual(DONE);
  expect(game.ran).toEqual(["ban Mossfox griefed @\u200ca see https://x.org/secret"]);
  expect(file()).toMatchObject([{ ...fox, source: "Rcon", expires: "forever" }]);
  expect(mira.seen()).toMatchObject({ banned: [{ player: "Mossfox", until: null, reason: "griefed @a see https://x.org/secret" }], whitelist: ["TinkerTom"], requests: [{ name: "lena_baut" }] });
  expect("discord" in mira.seen().banned[0]).toBe(false);
  expect([jonas.seen().banned, jonas.seen().requests.length]).toEqual([[], 1]);
  // All of it in one event, the first one.
  expect(mira.stream.heard().slice(before).filter(({ type }) => type === "server").length).toBe(1);
  expect([game.listed, game.left, tries()]).toEqual([["TinkerTom"], [FOX], 0]);
  expect(db.prepare("SELECT server FROM joinRequests ORDER BY id").pluck().all()).toEqual(["survival", "creative"]);
  expect(db.prepare("SELECT count(*) FROM skins WHERE uuid = ?").pluck().get(FOX)).toBe(1);
  // For ever twice changes nothing.
  expect(await mira.ban("Mossfox", { reason: "other" })).toEqual(DONE);
  expect([game.ran.length, mira.seen().banned[0].reason.slice(0, 7), log().length]).toEqual([1, "griefed", 1]);
  expect(await mira.unban("MOSSFOX")).toEqual(DONE);
  expect([file(), rows(), mira.seen().banned, await mira.unban("Mossfox")]).toEqual([[], [], [], DONE]);
  expect(log()).toEqual(['banned mira {"player":"Mossfox","reason":"griefed @a see \u2026"}', 'unbanned mira {"player":"Mossfox"}']);
  expect(db.prepare("SELECT count(*) FROM skins WHERE uuid = ?").pluck().get(FOX)).toBe(0);
  await parts.bans.look("survival");
  expect(rows()).toEqual([]);
});

test("a ban with an end keeps the whitelist, has no end in the file, and the server lifts it when the time is up", async () => {
  const { as, start, put, file, game, rows, log, time, parts, db } = await filled();
  put([fox], "whitelist.json");
  await start();
  const mira = await as("mira");
  const from = Date.now();
  expect(await mira.ban("Mossfox", { reason: "a", lasts: HOUR })).toEqual(DONE);
  const [{ until }] = mira.seen().banned;
  expect(until! - from - HOUR).toBeLessThan(5000);
  expect([file()[0].expires, mira.seen().whitelist]).toEqual(["forever", ["Mossfox"]]);
  // Another end alone needs no command, another reason does.
  expect(await mira.ban("Mossfox", { reason: "a", lasts: 24 * HOUR })).toEqual(DONE);
  expect([game.ran.length, mira.seen().banned[0].until! > until! + 22 * HOUR]).toEqual([1, true]);
  expect(await mira.ban("Mossfox", { reason: "b", lasts: HOUR })).toEqual(DONE);
  expect([game.ran.slice(1), mira.seen().banned]).toEqual([["pardon Mossfox", "ban Mossfox b"], [{ player: "Mossfox", until: expect.any(Number), reason: "b" }]]);
  time.ahead = HOUR - 60_000;
  await parts.bans.look("survival");
  expect(rows()).toEqual(["Mossfox"]);
  time.ahead = HOUR + 1000;
  await parts.bans.look("survival");
  expect([rows(), file(), mira.seen().banned, log().at(-1)]).toEqual([[], [], [], 'banEnded server {"player":"Mossfox"}']);
  // From one with an end to one that stays, with the same reason: off the whitelist, without a command.
  await mira.ban("Mossfox", { reason: "c", lasts: HOUR });
  game.ran.length = 0;
  await mira.ban("Mossfox", { reason: "c" });
  expect([game.ran, mira.seen().whitelist, mira.seen().banned[0].until, db.prepare("SELECT count(*) FROM whitelist").pluck().get()]).toEqual([[], [], null, 0]);
});

test("while the server is off the file is written, and what ended meanwhile is gone before it starts", async () => {
  const { as, start, stop, file, game, rows, log, time, parts } = await filled();
  const mira = await as("mira");
  expect(await mira.ban("Mossfox", { lasts: HOUR })).toEqual(DONE);
  expect(await mira.ban("TinkerTom", { reason: "b" })).toEqual(DONE);
  expect(file()).toEqual([{ ...tom, created: expect.stringMatching(/ \+0000$/), source: "Specula", expires: "forever", reason: "b" }, { ...fox, created: expect.any(String), source: "Specula", expires: "forever" }]);
  time.ahead = 2 * HOUR;
  await parts.bans.look("survival");
  expect([rows(), file().length, log().at(-1)]).toEqual([["TinkerTom"], 1, 'banEnded server {"player":"Mossfox"}']);
  await mira.ban("Mossfox", { lasts: HOUR });
  time.ahead = 4 * HOUR;
  await start();
  expect([[...game.list.keys()], rows(), game.ran]).toEqual([[TOM], ["TinkerTom"], []]);
  await stop();
  expect(await mira.unban("TinkerTom")).toEqual(DONE);
  expect([file(), rows()]).toEqual([[], []]);
});

test("one that starts is waited for, one that stops refuses", async () => {
  const { as, go, docker, game, db, rows, stateIs, pathOf } = await filled();
  const mira = await as("mira");
  const up = docker.hold("join");
  go();
  await expect.poll(() => docker.asked.at(-1), { timeout: 3000 }).toBe("join survival");
  const ban = mira.ban("Mossfox");
  await new Promise((done) => setTimeout(done, 100));
  expect([rows(), existsSync(pathOf())]).toEqual([[], false]);
  up();
  expect([await ban, game.ran, rows()]).toEqual([DONE, ["ban Mossfox"], ["Mossfox"]]);
  await stateIs("online");
  db.exec("UPDATE servers SET state = 'stopping' WHERE id = 'survival'");
  expect([await mira.ban("TinkerTom"), await mira.unban("Mossfox")]).toEqual(Array(2).fill(refused(503, "busy")));
  db.exec("UPDATE servers SET state = 'starting' WHERE id = 'survival'");
  expect(await mira.ban("TinkerTom")).toEqual(refused(503, "busy"));
  expect([rows(), game.ran.length]).toEqual([["Mossfox"], 1]);
});

test("a game that does not do it leaves all as before, with an honest answer and nothing in the log", async () => {
  const { as, start, file, rows, log, game, parts, put, tries } = await filled();
  put([tom], "whitelist.json");
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox", { lasts: HOUR, reason: "a" });
  const before = [file(), rows(), mira.seen()];
  game.how = "deaf";
  expect([await mira.ban("TinkerTom"), await mira.unban("Mossfox"), await mira.ban("Mossfox", { reason: "other" })]).toEqual(Array(3).fill(refused(503, "notTaken")));
  expect([file(), rows(), mira.seen()]).toEqual(before);
  game.how = "fine";
  await parts.bans.look("survival");
  expect([file(), rows(), mira.seen(), log().length, tries()]).toEqual([...before, 1, 0]);
});

test("a command that runs without an answer counts by the file, and a refused one that runs late is taken back", async () => {
  const { as, start, file, rows, log, game, parts, rcon, tries, db } = await filled();
  await start();
  const mira = await as("mira");
  game.how = "mute";
  expect([await mira.ban("Mossfox", { lasts: HOUR, reason: " <b>\u00fc\n@a \u{1f600}" }), rows(), log().length]).toEqual([DONE, ["Mossfox"], 1]);
  rcon.cut();
  game.how = "fine";
  // Not sooner: nothing goes out behind a question without an answer.
  game.before = () => void (game.how = "dead");
  let answer: unknown;
  await expect.poll(async () => ((answer = await mira.ban("TinkerTom", { reason: "late" })), game.how), { timeout: 5000 }).toBe("dead");
  game.before = null;
  expect([answer, rows(), tries()]).toEqual([refused(503, "notTaken"), ["Mossfox"], 1]);
  game.run("ban TinkerTom late");
  expect(file().length).toBe(2);
  rcon.cut();
  game.how = "fine";
  await expect.poll(async () => (await parts.bans.look("survival"), file().length), { timeout: 5000 }).toBe(1);
  expect([rows(), log().length, tries(), mira.banned()]).toEqual([["Mossfox"], 1, 0, ["Mossfox"]]);
  expect(db.prepare("SELECT until FROM bans").pluck().get()).toBeGreaterThan(0);
});

test("without a line nothing begins", async () => {
  const { as, start, rows, rcon, tries } = await filled();
  await start();
  const mira = await as("mira");
  await rcon.close();
  await expect.poll(async () => (await mira.ban("Mossfox"))[1]).toEqual({ error: "noLine" });
  expect([rows(), tries()]).toEqual([[], 0]);
});

test("a name is no command, a reason is one line, and only the lengths there are count", async () => {
  const { as, start, rows, playerCalled, game, put, parts, file } = await filled();
  await start();
  const mira = await as("mira");
  for (const name of ["@a", "ab", "x".repeat(17), "Moss fox", "a\nstop", "../x", "Mossfox;", ".Steve", FOX]) expect([name, await mira.ban(name)]).toEqual([name, refused(400, "invalid")]);
  for (const body of [{ lasts: 5 }, { lasts: "3600000" }, { lasts: 0 }, { lasts: undefined }, { reason: null }, { reason: 5 }, { inDiscord: "x" }, { inDiscord: { name: "a" } }, { inDiscord: { name: "a", server: "b", id: "1" } }, { until: 5 }, { inDiscord: undefined }]) expect([body, await mira.ban("Mossfox", body)]).toEqual([body, refused(400, "invalid")]);
  expect([playerCalled.mock.calls, game.ran]).toEqual([[], []]);
  expect(await mira.ban("Nobody99")).toEqual(refused(404, "noSuchPlayer"));
  playerCalled.mockRejectedValueOnce(new Refusal("wait", 900)).mockRejectedValueOnce(new Refusal("mojangDown"));
  expect([await mira.ban("Mossfox"), await mira.ban("Mossfox"), await mira.unban("@a"), rows()]).toEqual([[429, { error: "wait", waitFor: 900 }], refused(503, "mojangDown"), DONE, []]);
  expect(await mira.ban("Mossfox", { reason: `a\r\nstop\u0000${"x".repeat(300)}` })).toEqual(DONE);
  expect(game.ran).toEqual([`ban Mossfox a stop ${"x".repeat(193)}`]);
  // A name the server gave counts when it is known there, and one that is none never gets into a command.
  const strange = { uuid: NEW, name: "@a\nstop" };
  put([...file(), op({ uuid: LENA, name: ".Steve" }), op(strange)]);
  game.load();
  await parts.bans.look("survival");
  expect(mira.banned()).toEqual(["Mossfox", NEW, ".Steve"]);
  game.ran.length = 0;
  expect(await mira.ban(NEW, { reason: "x" })).toEqual(refused(400, "invalid"));
  expect(await mira.unban(NEW)).toEqual(refused(503, "notTaken"));
  expect([game.ran, rows().length]).toEqual([[], 3]);
});

test("the right counts again after the lookup and after the wait, and only on this server", async () => {
  const { as, rows, db, playerCalled, fill, start, game } = await filled();
  await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  const [mira, nora, jonas] = [await as("mira"), await as("nora"), await as("jonas")];
  expect([await jonas.ban("Mossfox"), await jonas.unban("Mossfox"), await nora.ban("Mossfox", { server: "creative" }), await nora.unban("Mossfox", "creative")]).toEqual(Array(4).fill(refused(403, "forbidden")));
  expect([await mira.ban("Mossfox", { server: "creative" }), await mira.ban("Mossfox", { server: "old" }), await mira.unban("Mossfox", "creative")]).toEqual(Array(3).fill(refused(404, "unknown")));
  expect(playerCalled).not.toHaveBeenCalled();
  const role = (name: string) => db.exec(`UPDATE roles SET role = '${name}' WHERE server = 'survival'`);
  playerCalled.mockImplementationOnce(async () => (role("helper"), fox));
  expect(await mira.ban("Mossfox")).toEqual(refused(403, "forbidden"));
  role("moderator");
  await start();
  await mira.ban("Mossfox");
  game.how = "dead";
  const first = mira.unban("Mossfox");
  await expect.poll(() => game.ran.length).toBe(2);
  playerCalled.mockClear();
  const second = mira.ban("TinkerTom");
  await expect.poll(() => playerCalled.mock.calls.length).toBe(1);
  role("helper");
  expect([await second, rows()]).toEqual([refused(403, "forbidden"), ["Mossfox"]]);
  await first;
});

test("a name that two had: the one on the whitelist counts, then whoever has it today", async () => {
  const { as, start, put, file, game, rows, players, playerCalled } = await filled();
  const old = op({ uuid: NEW, name: "Mossfox" });
  put([old]);
  put([fox], "whitelist.json");
  await start();
  const mira = await as("mira");
  expect([await mira.ban("Mossfox"), file().map(({ uuid }) => uuid).sort(), mira.seen().whitelist, playerCalled.mock.calls.length]).toEqual([DONE, [FOX, NEW], [], 0]);
  // Not on the whitelist: only Mojang knows.
  put([old]);
  game.load();
  expect([await mira.ban("Mossfox"), file().map(({ uuid }) => uuid).sort(), game.ran.length]).toEqual([DONE, [FOX, NEW], 2]);
  expect([await mira.ban("Mossfox"), rows().length, game.ran.length]).toEqual([DONE, 2, 2]);
  players.delete("mossfox");
  expect(await mira.ban("Mossfox")).toEqual(DONE);
  playerCalled.mockRejectedValueOnce(new Refusal("mojangDown"));
  expect([await mira.ban("Mossfox"), rows().length, game.ran.length]).toEqual([refused(503, "mojangDown"), 2, 2]);
});

test("whoever plays under that name is banned, not someone on a list who had it before, and Mojang is not asked", async () => {
  const { as, start, stop, put, file, game, rows, log, players, playerCalled, nameOf, plays, db } = await filled();
  put([{ ...lena, name: "Mossfox" }], "whitelist.json");
  put([op(tom), op({ uuid: NEW, name: "TinkerTom" })]);
  await start();
  const mira = await as("mira");
  plays([fox]);
  expect([await mira.ban("mossFOX", { lasts: HOUR, reason: "a" }), game.ran, log()]).toEqual([DONE, ["ban Mossfox a"], ['banned mira {"player":"Mossfox","reason":"a","lasts":3600000}']]);
  expect([file().map(({ uuid }) => uuid), mira.seen().whitelist]).toEqual([[TOM, NEW, FOX], ["Mossfox"]]);
  // Someone else with the name of one who is banned for ever.
  const other = { uuid: uuid(5), name: "TinkerTom" };
  players.set("tinkertom", other);
  plays([other]);
  expect([await mira.ban("TinkerTom"), file().at(-1)!.uuid, game.ran.length]).toEqual([DONE, other.uuid, 2]);
  expect([playerCalled.mock.calls, nameOf.mock.calls]).toEqual([[], []]);
  // Nobody else has to do with it: who plays on another server, and who played before this one stopped.
  const gone = { uuid: uuid(6), name: "lena_baut" };
  plays([gone], "creative");
  expect([await mira.ban("lena_baut"), file().at(-1)!.uuid, playerCalled.mock.calls.length]).toEqual([DONE, LENA, 1]);
  await mira.unban("lena_baut");
  plays([gone]);
  await stop();
  db.prepare("UPDATE servers SET online = ? WHERE id = 'survival'").run(JSON.stringify([{ ...gone, joinedAt: 1 }]));
  expect([await mira.ban("lena_baut"), file().some(({ uuid }) => uuid === LENA), file().some(({ uuid }) => uuid === gone.uuid), rows().length]).toEqual([DONE, true, false, 5]);
});

test("a player with a name that Mojang does not know is banned while they play, after they left and while the server is off, and is free again", async () => {
  const { as, start, stop, file, game, rows, players, playerCalled, nameOf, plays } = await filled();
  await start();
  const mira = await as("mira");
  const [steve, before] = [{ uuid: "00000000-0000-0000-0009-01f000000001", name: ".Steve" }, { uuid: "00000000-0000-0000-0009-01f000000002", name: ".Steve" }];
  players.set(".steve", steve);
  // Another server's do not count.
  plays([steve], "creative", 9);
  plays([], "creative", 10);
  expect([await mira.ban(".Steve"), game.ran]).toEqual([refused(400, "invalid"), []]);
  plays([steve]);
  expect([await mira.ban(".steve"), file().map(({ uuid }) => uuid), game.ran]).toEqual([DONE, [steve.uuid], ["ban .Steve"]]);
  nameOf.mockRejectedValue(new Refusal("noSuchPlayer"));
  expect([await mira.unban(".Steve"), file(), rows()]).toEqual([DONE, [], []]);
  nameOf.mockClear();
  // Both left, the newer one counts.
  plays([before], "survival", 1);
  plays([steve], "survival", 2);
  plays([], "survival", 3);
  expect([await mira.ban(".sTEVE"), file().map(({ uuid }) => uuid), await mira.ban(".Alex")]).toEqual([DONE, [steve.uuid], refused(400, "invalid")]);
  await mira.unban(".Steve");
  nameOf.mockClear();
  await stop();
  expect([await mira.ban(".Steve"), file().map(({ uuid }) => uuid)]).toEqual([DONE, [steve.uuid]]);
  expect([playerCalled.mock.calls, nameOf.mock.calls]).toEqual([[], []]);
});

test("someone who left while the ban waited, with someone else under that name, is not banned, and the other one neither", async () => {
  const { as, start, file, game, rows, log, plays, parts, tries } = await filled();
  await start();
  const mira = await as("mira");
  plays([fox]);
  game.before = () => {
    game.before = null;
    plays([{ uuid: NEW, name: "Mossfox" }]);
    game.cache.set("mossfox", { uuid: NEW, name: "Mossfox" });
  };
  expect([await mira.ban("Mossfox", { reason: "x" }), game.ran]).toEqual([refused(503, "notTaken"), ["ban Mossfox x", "pardon Mossfox"]]);
  await parts.bans.look("survival");
  expect([file(), rows(), log(), tries()]).toEqual([[], [], [], 0]);
});

test("a change is over before the page gives up, also one that waited for its turn on a slow game", async () => {
  // Ten times shorter than the real ones, so 30 seconds are 3.
  const { as, start, put, game, nameOf } = await filled({ lists: { look: 100_000, broken: 6000, most: 500, often: 50, waits: 1500 } });
  put([tom, lena], "whitelist.json");
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox");
  await mira.ban("TinkerTom", { lasts: HOUR, reason: "a" });
  nameOf.mockImplementation(async () => (await new Promise((done) => setTimeout(done, 450)), "Birke"));
  game.how = "dead";
  const first = mira.unban("Mossfox");
  await new Promise((done) => setTimeout(done, 900));
  const from = performance.now();
  setTimeout(() => (game.how = "mute"), 2200);
  await Promise.all([mira.unban("TinkerTom"), first]);
  expect(performance.now() - from).toBeLessThan(2800);
  const again = performance.now();
  await mira.ban("TinkerTom", { reason: "b" });
  expect(performance.now() - again).toBeLessThan(2800);
}, 20_000);

test("two at the same moment both count, also for the same player, and one that waited too long is refused", async () => {
  const { as, start, rows, log, file } = await filled();
  await start();
  const mira = await as("mira");
  expect(await Promise.all([mira.ban("Mossfox"), mira.ban("TinkerTom", { lasts: HOUR }), mira.ban("Mossfox"), mira.ban("lena_baut")])).toEqual(Array(4).fill(DONE));
  expect([rows(), file().length, log().filter((line) => line.startsWith("banned")).length]).toEqual([["lena_baut", "Mossfox", "TinkerTom"], 3, 3]);
  expect(await Promise.all([mira.unban("lena_baut"), mira.unban("Mossfox"), mira.unban("lena_baut")])).toEqual(Array(3).fill(DONE));
  expect([rows(), log().filter((line) => line.startsWith("unbanned")).length]).toEqual([["TinkerTom"], 2]);
  const late = await filled({ lists: { ...LISTS, waits: 30 } });
  await late.start();
  late.game.how = "dead";
  const page = await late.as("mira");
  expect(await Promise.all([page.ban("Mossfox"), page.ban("TinkerTom")])).toEqual([refused(503, "notTaken"), refused(503, "busy")]);
});

test("someone with another name today: that name lifts the ban, and whoever the game finds instead keeps what they had", async () => {
  const { as, start, rows, game, players, nameOf, parts, db, file, log, put } = await filled();
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox", { lasts: HOUR });
  // Mossfox is Birke today, and someone else has the name.
  players.set("birke", { uuid: FOX, name: "Birke" }).set("mossfox", { uuid: NEW, name: "Mossfox" });
  game.cache.clear();
  game.ran.length = 0;
  expect([await mira.unban("Mossfox"), game.ran, rows()]).toEqual([DONE, ["pardon Birke"], []]);
  // The game still believes that the name is an older player's. The one who is meant cannot be banned then, and the other one is free again.
  game.cache.set("mossfox", { uuid: TOM, name: "TinkerTom" });
  game.cache.set("mossfox", { uuid: TOM, name: "Mossfox" });
  expect(await mira.ban("Mossfox", { reason: "x" })).toEqual(refused(503, "notTaken"));
  expect([file(), rows(), game.ran.slice(-2)]).toEqual([[], [], ["ban Mossfox x", "pardon Mossfox"]]);
  // A lifted ban that hits another banned one: that one is banned again, until the same moment.
  game.cache.clear();
  await mira.ban("TinkerTom", { lasts: HOUR, reason: "keep" });
  put([...file(), op({ uuid: LENA, name: "lena_baut" })]);
  game.load();
  await parts.bans.look("survival");
  const until = db.prepare("SELECT until FROM bans WHERE uuid = ?").pluck();
  const before = until.get(TOM);
  players.delete("lena_baut");
  nameOf.mockRejectedValue(new Refusal("mojangDown"));
  game.cache.set("lena_baut", tom);
  const count = log().length;
  expect(await mira.unban("lena_baut")).toEqual(refused(503, "notTaken"));
  await parts.bans.look("survival");
  expect([rows(), until.get(TOM), file().length, log().length]).toEqual([["lena_baut", "TinkerTom"], before, 2, count]);
});

test("a command that hit someone else and could not be put right at once is put right by the next look", async () => {
  const { as, start, rows, game, players, time, file, log, parts, tries } = await filled();
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox", { lasts: HOUR });
  await mira.ban("TinkerTom", { reason: "for ever" });
  // Mossfox has another name, and TinkerTom took the old one.
  players.clear();
  players.set("foxnew", { uuid: FOX, name: "FoxNew" }).set("mossfox", { uuid: TOM, name: "Mossfox" });
  game.cache.clear();
  game.deafTo = /^ban /;
  time.ahead = HOUR + 1000;
  await parts.bans.look("survival");
  expect([rows(), file().length, tries()]).toEqual([["TinkerTom"], 0, 1]);
  game.deafTo = null;
  await parts.bans.look("survival");
  expect([file().map(({ uuid, reason }) => [uuid, reason]), tries(), log().slice(2)]).toEqual([[[TOM, "for ever"]], 0, ['banEnded server {"player":"Mossfox"}']]);
  // A ban that hits someone who is free, and cannot be lifted again.
  game.cache.set("lena_baut", { uuid: NEW, name: "lena_baut" });
  players.set("lena_baut", lena);
  game.deafTo = /^pardon /;
  expect([await mira.ban("lena_baut", { reason: "x" }), file().length]).toEqual([refused(503, "notTaken"), 2]);
  await parts.bans.look("survival");
  game.deafTo = null;
  await parts.bans.look("survival");
  expect([rows().length, file().length, tries()]).toEqual([1, 1, 0]);
});

test("what an operator bans meanwhile stays theirs: while a ban waits for Mojang, while others are lifted, and after one that broke off", async () => {
  const { as, start, stop, put, rows, game, time, file, log, parts, tries, db, nameOf } = await filled();
  put([tom], "whitelist.json");
  await start();
  const mira = await as("mira");
  nameOf.mockImplementationOnce(async () => (game.run("ban TinkerTom", "Server"), "TinkerTom"));
  expect(await mira.ban("TinkerTom", { lasts: HOUR })).toEqual(refused(503, "notTaken"));
  await parts.bans.look("survival");
  expect([mira.seen().banned, game.ran, log(), tries()]).toEqual([[{ player: "TinkerTom", until: null, reason: "" }], [], [], 0]);
  await mira.unban("TinkerTom");
  // The same in the console of Specula, which the game notes as it does for Specula itself. Then while a ban is replaced, after its pardon.
  nameOf.mockImplementationOnce(async () => (game.run("ban TinkerTom"), "TinkerTom"));
  expect(await mira.ban("TinkerTom", { lasts: HOUR })).toEqual(refused(503, "notTaken"));
  await parts.bans.look("survival");
  expect([mira.seen().banned, file().length, tries()]).toEqual([[{ player: "TinkerTom", until: null, reason: "" }], 1, 0]);
  nameOf.mockImplementationOnce(async () => "TinkerTom").mockImplementationOnce(async () => (game.run("ban TinkerTom new"), "TinkerTom"));
  expect(await mira.ban("TinkerTom", { lasts: HOUR, reason: "new" })).toEqual(refused(503, "notTaken"));
  await parts.bans.look("survival");
  expect([mira.seen().banned, file().length, tries()]).toEqual([[{ player: "TinkerTom", until: null, reason: "new" }], 1, 0]);
  await mira.unban("TinkerTom");
  // Two are over, and the second one is banned anew while the first is lifted.
  await mira.ban("Mossfox", { lasts: HOUR });
  await mira.ban("TinkerTom", { lasts: HOUR });
  game.ran.length = 0;
  game.before = () => {
    game.before = null;
    const other = game.ran[0].endsWith("Mossfox") ? "TinkerTom" : "Mossfox";
    game.run(`pardon ${other}`);
    game.run(`ban ${other} for good`, "Server");
  };
  time.ahead = HOUR + 1000;
  await parts.bans.look("survival");
  await parts.bans.look("survival");
  expect([game.ran.length, file().map(({ reason }) => reason), rows().length, log().filter((line) => line.startsWith("banEnded")).length]).toEqual([1, ["for good"], 1, 1]);
  // Specula died in a ban, and then an operator made the same.
  db.prepare("INSERT INTO banTries VALUES ('survival', ?, '')").run(LENA);
  game.run("ban lena_baut", "Server");
  await parts.bans.look("survival");
  expect([rows().includes("lena_baut"), file().length, tries()]).toEqual([true, 2, 0]);
  await stop();
  db.prepare("INSERT INTO banTries VALUES ('survival', ?, '')").run(NEW);
  put([...file(), op({ uuid: NEW, name: "Birke" }, "")]);
  await parts.bans.look("survival");
  expect([rows().includes("Birke"), file().length, tries()]).toEqual([true, 3, 0]);
});

test("a command that ran only after Specula tried the next name counts", async () => {
  const { as, start, put, game, rows } = await filled();
  put([{ uuid: TOM, name: "OldTom" }], "whitelist.json");
  await start();
  const mira = await as("mira");
  const real = vi.mocked(readBans).getMockImplementation()!;
  onTestFinished(() => void vi.mocked(readBans).mockImplementation(real));
  game.deafTo = /^ban/;
  let reads = 0;
  vi.mocked(readBans).mockImplementation((...files) => {
    // One before the change, one before the command and three after it: the next is for the second name.
    if (++reads === 6) game.run("ban TinkerTom");
    return real(...files);
  });
  expect([await mira.ban("OldTom"), game.ran, rows()]).toEqual([DONE, ["ban TinkerTom"], ["TinkerTom"]]);
});

const NOBODY = "That player does not exist";
test("a name the game cannot look up yet gets the same command once more, and nothing else is sent twice", async () => {
  const { as, start, game, rows, file, tries } = await filled({ lists: { ...LISTS, most: 1000 } });
  await start();
  const mira = await as("mira");
  const sent = () => game.ran.splice(0);
  game.lost = [NOBODY];
  expect([await mira.ban("Mossfox", { reason: "a" }), sent(), rows(), tries()]).toEqual([DONE, ["ban Mossfox a", "ban Mossfox a"], ["Mossfox"], 0]);
  // Minecraft 1.12.
  game.lost = ["Could not ban player TinkerTom"];
  expect([await mira.ban("TinkerTom"), sent(), rows().length]).toEqual([DONE, ["ban TinkerTom", "ban TinkerTom"], 2]);
  game.lost = [NOBODY, NOBODY];
  expect([await mira.unban("Mossfox"), sent(), rows()]).toEqual([DONE, Array(3).fill("pardon Mossfox"), ["TinkerTom"]]);
  for (const other of ["Could not unban player TinkerTom", "No", ""]) {
    game.lost = [other];
    expect([await mira.unban("TinkerTom"), sent()]).toEqual([refused(503, "notTaken"), ["pardon TinkerTom"]]);
  }
  game.lost = ["No"];
  expect([await mira.ban("Mossfox"), sent(), file().length]).toEqual([refused(503, "notTaken"), ["ban Mossfox"], 1]);
}, 20_000);

test("a name the game never knows ends in a refusal before the page gives up, after the other name was tried too", async () => {
  // Ten times shorter than the real ones, so 30 seconds are 3.
  const { as, start, put, game, rows, file, tries, nameOf, log } = await filled({ lists: { look: 100_000, broken: 6000, most: 500, often: 50, waits: 1500 } });
  put([{ uuid: TOM, name: "OldTom" }], "whitelist.json");
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox");
  const before = [file(), rows(), log()];
  game.ran.length = 0;
  game.lost = Array(1000).fill(NOBODY);
  nameOf.mockImplementation(async (id) => (await new Promise((done) => setTimeout(done, 450)), id === TOM ? "TinkerTom" : "Mossfox"));
  for (const [ask, names] of [[() => mira.ban("OldTom"), ["ban TinkerTom", "ban OldTom"]], [() => mira.unban("Mossfox"), ["pardon Mossfox"]]] as const) {
    const from = performance.now();
    expect(await ask()).toEqual(refused(503, "notTaken"));
    expect(performance.now() - from).toBeLessThan(2800);
    const ran = game.ran.splice(0);
    expect([[...new Set(ran)], ran.length > names.length]).toEqual([names, true]);
  }
  expect([file(), rows(), log(), tries()]).toEqual([...before, 0]);
}, 20_000);

/** For a test that is about answers that come: none is late on a slow computer. */
const PATIENT = { ...LISTS, most: 10_000, waits: 10_000 };
test("what an operator does while the game does not know the name stays, also the same ban in the console of Specula", async () => {
  const { as, start, game, rows, file, tries, parts, log, time } = await filled({ lists: PATIENT });
  await start();
  const mira = await as("mira");
  const once = (what: () => void) => () => ((game.before = game.listing = null), what());
  const forEver = async (ran: number, reason = "") => {
    await parts.bans.look("survival");
    expect([mira.seen().banned, file().length, tries(), game.ran.splice(0).length]).toEqual([[{ player: "Mossfox", until: null, reason }], 1, 0, ran]);
  };
  // Before the second try, right before the command itself, and once Specula gave up.
  game.lost = [NOBODY];
  game.before = once(() => game.run("ban Mossfox"));
  expect(await mira.ban("Mossfox", { lasts: HOUR })).toEqual(refused(503, "notTaken"));
  await forEver(1);
  // Lifted and banned anew while it is lifted, or while it gets another reason.
  game.lost = [NOBODY];
  game.before = once(() => (game.run("pardon Mossfox"), game.run("ban Mossfox more")));
  expect(await mira.unban("Mossfox")).toEqual(refused(503, "notTaken"));
  await forEver(1, "more");
  game.lost = [NOBODY];
  game.before = once(() => (game.run("pardon Mossfox"), game.run("ban Mossfox new")));
  expect(await mira.ban("Mossfox", { lasts: HOUR, reason: "new" })).toEqual(refused(503, "notTaken"));
  await forEver(1, "new");
  // Lifted by both.
  game.lost = [NOBODY];
  game.before = once(() => game.run("pardon Mossfox"));
  expect([await mira.unban("Mossfox"), game.ran.splice(0).length, rows()]).toEqual([DONE, 1, []]);
  game.before = once(() => game.run("ban Mossfox"));
  expect(await mira.ban("Mossfox", { lasts: HOUR })).toEqual(refused(503, "notTaken"));
  await forEver(1);
  expect(await mira.unban("Mossfox")).toEqual(DONE);
  game.ran.length = 0;
  game.lost = Array(1000).fill(NOBODY);
  game.before = () => void (time.passed += 4000);
  game.listing = once(() => game.run("ban Mossfox"));
  expect(await mira.ban("Mossfox", { lasts: HOUR })).toEqual(refused(503, "notTaken"));
  await parts.bans.look("survival");
  // No try is left, so nothing asked for it.
  game.listing?.();
  game.lost = [];
  await forEver(game.ran.length);
  expect(log().filter((line) => line.startsWith("banned"))).toEqual([]);
});

const another = [{ player: "TinkerTom", until: null, reason: "by hand" }];
test.each([
  ["before the command ran", 0, "TinkerTom"],
  ["while Specula still waits", 6, "TinkerTom"],
  ["before the next name", 6, "OldTom"],
])("an operator's ban with another reason stays theirs when the answer of the game is lost, %s", async (_, atRead, name) => {
  const { as, start, put, game, rcon, file, tries, parts, log } = await filled();
  put([{ uuid: TOM, name }], "whitelist.json");
  await start();
  const mira = await as("mira");
  const real = vi.mocked(readBans).getMockImplementation()!;
  onTestFinished(() => void vi.mocked(readBans).mockImplementation(real));
  const ban = () => ((game.before = null), game.run("ban TinkerTom by hand"));
  game.how = atRead ? "dead" : "mute";
  if (!atRead) game.before = ban;
  let reads = 0;
  // One before the change, one before the command and three after it.
  vi.mocked(readBans).mockImplementation((...files) => (++reads === atRead && ban(), real(...files)));
  expect(await mira.ban(name, { lasts: HOUR, reason: "x" })).toEqual(refused(503, "notTaken"));
  game.how = "fine";
  rcon.cut();
  await expect.poll(async () => (await parts.bans.look("survival"), tries())).toBe(0);
  expect([file().length, mira.seen().banned, log()]).toEqual([1, another, []]);
});

test("an operator's ban with another reason stays theirs when it comes right before the command with the next name", async () => {
  const { as, start, put, game, tries, parts, log } = await filled({ lists: PATIENT });
  put([{ uuid: TOM, name: "OldTom" }], "whitelist.json");
  await start();
  const mira = await as("mira");
  game.cache.set("oldtom", tom);
  game.how = "deaf";
  game.before = () => {
    if (game.ran.at(-1) !== "ban OldTom x") return;
    game.how = "fine";
    game.run("ban TinkerTom by hand");
  };
  expect([await mira.ban("OldTom", { lasts: HOUR, reason: "x" }), game.ran]).toEqual([refused(503, "notTaken"), ["ban TinkerTom x", "ban OldTom x"]]);
  await parts.bans.look("survival");
  expect([mira.seen().banned, tries(), log()]).toEqual([another, 0, []]);
});

test("a ban that never went out, behind a slow command of the console, does not take the one from there for its own", async () => {
  const { as, start, game, rcon, file, tries, parts, log } = await filled();
  await start();
  const [mira, adam] = [await as("mira"), await as("adam")];
  game.how = "dead";
  const typed = adam.call("POST", "/api/servers/survival/command", { command: "ban Mossfox" });
  await expect.poll(() => game.ran.length).toBe(1);
  const real = vi.mocked(readBans).getMockImplementation()!;
  onTestFinished(() => void vi.mocked(readBans).mockImplementation(real));
  let reads = 0;
  vi.mocked(readBans).mockImplementation(async (...files) => {
    const list = await real(...files);
    // The one right before the command of Specula.
    if (++reads === 2) game.run("ban Mossfox");
    return list;
  });
  expect(await mira.ban("Mossfox", { lasts: HOUR })).toEqual(refused(503, "notTaken"));
  await parts.bans.look("survival");
  expect([game.ran.length, file().length, mira.seen().banned, tries(), log()]).toEqual([1, 1, [{ player: "Mossfox", until: null, reason: "" }], 0, []]);
  rcon.cut();
  await typed;
});

test.each([["for good", "Rcon"], ["keep", "Server"]])("someone else gets back what they had, but not when an operator banned them anew meanwhile: %s from %s", async (reason, source) => {
  const { as, start, game, file, parts, tries } = await filled({ lists: PATIENT });
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox");
  await mira.ban("TinkerTom", { lasts: HOUR, reason: "keep" });
  game.cache.set("mossfox", tom);
  game.before = () => game.ran.at(-1) === "ban Mossfox keep" && ((game.before = null), game.run(`ban TinkerTom ${reason}`, source));
  game.ran.length = 0;
  expect([await mira.unban("Mossfox"), game.ran]).toEqual([refused(503, "notTaken"), ["pardon Mossfox", "ban Mossfox keep"]]);
  await expect.poll(async () => (await parts.bans.look("survival"), tries())).toBe(0);
  expect([file().length, mira.seen().banned.find((one) => one.player === "TinkerTom")]).toEqual([2, { player: "TinkerTom", until: null, reason }]);
});

test("whoever gets their ban back keeps its end also with a plugin that changes the reasons", async () => {
  const { as, start, game, file, parts, tries, db } = await filled({ lists: { ...LISTS, most: 1000 } });
  const run = game.run;
  game.run = (text, source) => run(text.replace(/^(ban \S+) /, "$1 [team] "), source);
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox");
  await mira.ban("TinkerTom", { lasts: HOUR, reason: "keep" });
  const until = () => db.prepare("SELECT until FROM bans WHERE uuid = ?").pluck().get(TOM);
  const before = until();
  game.cache.set("mossfox", tom);
  expect(await mira.unban("Mossfox")).toEqual(refused(503, "notTaken"));
  await expect.poll(async () => (await parts.bans.look("survival"), tries())).toBe(0);
  expect([file().length, until()]).toEqual([2, before]);
  // Specula died between its two commands. Then once more, and an operator is faster than it.
  const died = async () => {
    db.prepare("INSERT INTO banTries VALUES ('survival', ?, 'new')").run(TOM);
    game.run("pardon TinkerTom");
    await expect.poll(async () => (await parts.bans.look("survival"), tries())).toBe(0);
  };
  await died();
  expect([file().length, until()]).toEqual([2, before]);
  game.before = () => ((game.before = null), game.run("ban TinkerTom for good"));
  await died();
  await parts.bans.look("survival");
  expect([file().length, until(), before]).toEqual([2, null, expect.any(Number)]);
}, 20_000);

test.each([["nobody was banned", []], ["another ban was there", ["old"]]])("a first try that runs late is taken back, also when a second one with another reason never went out: %s", async (_, had) => {
  const { as, start, game, rcon, file, tries, parts, db } = await filled();
  await start();
  const mira = await as("mira");
  for (const reason of had) await mira.ban("TinkerTom", { lasts: HOUR, reason });
  const ends = () => db.prepare("SELECT until FROM bans").pluck().all();
  const before = ends();
  game.before = () => game.ran.at(-1) === "ban TinkerTom a" && void (game.how = "dead");
  for (const reason of ["a", "b"]) expect(await mira.ban("TinkerTom", { lasts: HOUR, reason })).toEqual(refused(503, "notTaken"));
  expect([game.ran.at(-1), tries()]).toEqual(["ban TinkerTom a", 1]);
  game.run("ban TinkerTom a");
  [game.how, game.before] = ["fine", null];
  rcon.cut();
  await expect.poll(async () => (await parts.bans.look("survival"), tries()), { timeout: 5000 }).toBe(0);
  expect([file().map(({ reason }) => reason), ends()]).toEqual([had, before]);
});

test.each(["the answer is lost", "the game never knew the name"])("a ban made while Specula only lifts the old one is an operator's, also with the same reason: %s", async (how) => {
  const isLost = how === "the answer is lost";
  const { as, start, game, rcon, file, tries, parts, log, time } = await filled({ lists: isLost ? LISTS : PATIENT });
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox", { lasts: HOUR, reason: "old" });
  const before = log();
  const anew = () => ((game.before = game.listing = null), game.run("pardon Mossfox"), void game.run("ban Mossfox new"));
  if (isLost) [game.how, game.lost, game.before] = ["mute", ["late"], anew];
  else [game.lost, game.listing, game.before] = [Array(1000).fill(NOBODY), anew, () => void (time.passed += 4000)];
  expect(await mira.ban("Mossfox", { lasts: HOUR, reason: "new" })).toEqual(refused(503, "notTaken"));
  [game.how, game.lost] = ["fine", []];
  if (isLost) rcon.cut();
  await expect.poll(async () => (await parts.bans.look("survival"), tries())).toBe(0);
  game.listing?.();
  await parts.bans.look("survival");
  expect([file().map(({ reason }) => reason), mira.seen().banned, log()]).toEqual([["new"], [{ player: "Mossfox", until: null, reason: "new" }], before]);
});

test("a first try that runs while the second one still asks for the name is taken back", async () => {
  const { as, start, put, game, rcon, nameOf, file, tries, parts, rows } = await filled();
  put([tom], "whitelist.json");
  await start();
  const mira = await as("mira");
  game.before = () => void (game.how = "dead");
  expect(await mira.ban("TinkerTom", { lasts: HOUR, reason: "a" })).toEqual(refused(503, "notTaken"));
  nameOf.mockImplementationOnce(async () => (game.run("ban TinkerTom a"), "TinkerTom"));
  expect([await mira.ban("TinkerTom", { lasts: HOUR, reason: "b" }), game.ran]).toEqual([refused(503, "notTaken"), ["ban TinkerTom a"]]);
  [game.how, game.before] = ["fine", null];
  rcon.cut();
  await expect.poll(async () => (await parts.bans.look("survival"), tries())).toBe(0);
  expect([file(), rows()]).toEqual([[], []]);
});

test.each(["the game is slow", "Specula ends"])("whoever a look gives their ban back keeps its end when nobody hears that it ran: %s", async (how) => {
  const { as, start, game, rcon, file, tries, parts, db, again } = await filled();
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox");
  await mira.ban("TinkerTom", { lasts: HOUR, reason: "keep" });
  const until = () => db.prepare("SELECT until FROM bans WHERE uuid = ?").pluck().get(TOM);
  const before = until();
  // Another reason broke off between its two commands.
  db.prepare("INSERT INTO banTries VALUES ('survival', ?, 'new')").run(TOM);
  game.run("pardon TinkerTom");
  const real = vi.mocked(readBans).getMockImplementation()!;
  onTestFinished(() => void vi.mocked(readBans).mockImplementation(real));
  game.before = () => void (how === "Specula ends" ? vi.mocked(readBans).mockRejectedValue(new Error("it ended")) : (game.how = "dead"));
  await parts.bans.look("survival");
  expect([game.ran.at(-1), tries()]).toEqual(["ban TinkerTom keep", 1]);
  vi.mocked(readBans).mockImplementation(real);
  game.before = null;
  let now = parts.bans;
  if (how === "Specula ends") now = again().bans;
  else {
    game.run("ban TinkerTom keep");
    game.how = "fine";
    rcon.cut();
  }
  expect(file().length).toBe(2);
  await expect.poll(async () => (await now.look("survival"), tries()), { timeout: 5000 }).toBe(0);
  expect([file().length, until(), before]).toEqual([2, before, expect.any(Number)]);
});

test.each(["comes late", "never comes", "never comes, and the server stops"])("a ban that only got another end stays when a command for another reason was sent before: it %s", async (how) => {
  const { as, start, stop, game, rcon, file, tries, parts, db } = await filled();
  await start();
  const mira = await as("mira");
  await mira.ban("Mossfox");
  await mira.ban("TinkerTom", { lasts: HOUR, reason: "old" });
  const now = () => file().find(({ uuid }) => uuid === TOM);
  const old = now();
  game.before = () => void (game.how = "dead");
  expect(await mira.ban("TinkerTom", { lasts: HOUR, reason: "new" })).toEqual(refused(503, "notTaken"));
  expect(await mira.ban("TinkerTom", { lasts: 24 * HOUR, reason: "old" })).toEqual(DONE);
  const row = () => db.prepare("SELECT reason, until FROM bans WHERE uuid = ?").get(TOM);
  const before = row();
  if (how === "comes late") game.run("pardon TinkerTom");
  game.ran.length = 0;
  [game.how, game.before] = ["fine", null];
  rcon.cut();
  if (how.endsWith("stops")) await stop();
  await expect.poll(async () => (await parts.bans.look("survival"), tries()), { timeout: 5000 }).toBe(0);
  await parts.bans.look("survival");
  expect([now(), row()]).toEqual([how === "comes late" ? { ...old, created: expect.any(String) } : old, before]);
  expect(game.ran.filter((text) => text !== "banlist players")).toEqual(how === "comes late" ? ["ban TinkerTom old"] : []);
});

test("a ban that the game writes after its answer keeps its end, also with a plugin that changes the reason", async () => {
  const { as, start, game, db } = await filled();
  await start();
  game.lost = ["Banned Mossfox: x"];
  game.before = () => void setTimeout(() => game.run("ban Mossfox [team] x"), 120);
  expect(await (await as("mira")).ban("Mossfox", { lasts: HOUR, reason: "x" })).toEqual(DONE);
  expect(db.prepare("SELECT reason, until FROM bans").all()).toEqual([{ reason: "[team] x", until: expect.any(Number) }]);
});

test("an operator's ban between two names the game does not know stays theirs", async () => {
  const { as, start, put, game, file, parts, time } = await filled({ lists: PATIENT });
  put([{ uuid: TOM, name: "OldTom" }], "whitelist.json");
  await start();
  const mira = await as("mira");
  const real = vi.mocked(readBans).getMockImplementation()!;
  onTestFinished(() => void vi.mocked(readBans).mockImplementation(real));
  game.lost = Array(1000).fill(NOBODY);
  game.before = () => void (time.passed += 4000);
  let last = 0;
  vi.mocked(readBans).mockImplementation((...files) => {
    // One look between two tries, so the second in a row is for the next name.
    if (game.ran.length && game.ran.length === last && !file().length) game.run("ban TinkerTom");
    last = game.ran.length;
    return real(...files);
  });
  game.run("pardon TinkerTom");
  put([]);
  expect([await mira.ban("OldTom", { lasts: HOUR }), new Set(game.ran)]).toEqual([refused(503, "notTaken"), new Set(["ban TinkerTom"])]);
  await parts.bans.look("survival");
  expect([file().length, mira.seen().banned]).toEqual([1, [{ player: "TinkerTom", until: null, reason: "" }]]);
});

test("an unban lifts only the ban that was there when it began, also with the next name and after a wait for Mojang", async () => {
  const { as, start, put, game, file, parts, nameOf, log, tries } = await filled();
  put([{ uuid: TOM, name: "OldTom" }], "whitelist.json");
  await start();
  const mira = await as("mira");
  const anew = (reason: string) => (game.run("pardon TinkerTom"), game.run(`ban TinkerTom ${reason}`, "Server"));
  const stays = async (reason: string) => {
    await parts.bans.look("survival");
    expect([file().map((one) => one.reason), mira.seen().banned, tries()]).toEqual([[reason], [{ player: "TinkerTom", until: null, reason }], 0]);
  };
  await mira.ban("TinkerTom", { lasts: HOUR });
  const before = log();
  // The game does not know the first name, and the ban is another one when it is the turn of the second.
  game.lost = Array(1000).fill(NOBODY);
  nameOf.mockImplementationOnce(async () => "TomToday");
  game.before = () => {
    if (game.ran.at(-1) !== "pardon TinkerTom") return;
    game.before = null;
    game.lost = [];
  };
  const real = vi.mocked(readBans).getMockImplementation()!;
  onTestFinished(() => void vi.mocked(readBans).mockImplementation(real));
  let last = 0;
  vi.mocked(readBans).mockImplementation((...files) => {
    // One look between two tries, so the second in a row is for the next name.
    if (last >= 0 && game.ran.at(-1) === "pardon TomToday" && game.ran.length === last) void (anew("for good"), (last = -1));
    if (last >= 0) last = game.ran.length;
    return real(...files);
  });
  expect(await mira.unban("TinkerTom")).toEqual(refused(503, "notTaken"));
  await stays("for good");
  for (const ask of [() => mira.unban("TinkerTom"), () => mira.ban("TinkerTom", { lasts: HOUR, reason: "x" })]) {
    nameOf.mockImplementationOnce(async () => (anew("even longer"), "TinkerTom"));
    expect(await ask()).toEqual(refused(503, "notTaken"));
    await stays("even longer");
  }
  expect(log()).toEqual(before);
});

test("a ban in a list that only the game reads can be lifted while the server runs: the game writes it whole", async () => {
  const { as, start, put, file, rows } = await filled();
  await start();
  const mira = await as("mira");
  for (const name of ["Mossfox", "TinkerTom"]) await mira.ban(name);
  put(file().map((one) => ({ ...one, created: "2027-1-1 1:2:3 +0000" })));
  expect([await mira.unban("Mossfox"), file().length, rows()]).toEqual([DONE, 1, ["TinkerTom"]]);
});

test("bans that are over and that the game cannot lift do not hold up the next one", async () => {
  // Three of them for 1 second each are more than the 2 that a change waits for its turn.
  const { as, start, game, time, rows, parts, players } = await filled({ lists: { ...LISTS, most: 1000 } });
  await start();
  const mira = await as("mira");
  for (const name of ["Mossfox", "TinkerTom", "lena_baut"]) await mira.ban(name, { lasts: HOUR });
  players.set("birke", { uuid: NEW, name: "Birke" });
  time.ahead = HOUR + 1000;
  game.ran.length = 0;
  game.before = () => void (game.lost = game.ran.at(-1)!.startsWith("pardon") ? [NOBODY] : []);
  const look = parts.bans.look("survival");
  expect(await mira.ban("Birke")).toEqual(DONE);
  await look;
  expect([game.ran.sort(), rows().length]).toEqual([["ban Birke", "pardon Mossfox", "pardon TinkerTom", "pardon lena_baut"], 4]);
});

test("someone who takes the name between two tries keeps what they had", async () => {
  const { as, start, game, rows, file, tries, parts, db } = await filled({ lists: { ...LISTS, most: 1000 } });
  await start();
  const mira = await as("mira");
  const taken = (by: string) => () => ((game.before = null), game.cache.set("mossfox", { uuid: by, name: "Mossfox" }));
  game.lost = [NOBODY];
  game.before = taken(NEW);
  expect(await mira.ban("Mossfox", { reason: "x" })).toEqual(refused(503, "notTaken"));
  expect([game.ran.splice(0), file(), rows()]).toEqual([["ban Mossfox x", "ban Mossfox x", "pardon Mossfox"], [], []]);
  game.cache.clear();
  await mira.ban("Mossfox");
  await mira.ban("TinkerTom", { lasts: HOUR, reason: "keep" });
  const until = () => db.prepare("SELECT until FROM bans WHERE uuid = ?").pluck().get(TOM);
  const before = until();
  game.ran.length = 0;
  game.lost = [NOBODY];
  game.before = taken(TOM);
  expect(await mira.unban("Mossfox")).toEqual(refused(503, "notTaken"));
  await parts.bans.look("survival");
  expect([game.ran, rows(), until(), file().length, tries()]).toEqual([["pardon Mossfox", "pardon Mossfox", "ban Mossfox keep"], ["Mossfox", "Mossfox"], before, 2, 0]);
}, 20_000);

test("a plugin that notes another source than the game does not make a ban of Specula someone else's", async () => {
  const { as, start, game } = await filled();
  await start();
  game.source = "Console";
  const mira = await as("mira");
  expect([await mira.ban("Mossfox", { lasts: HOUR }), mira.seen().banned]).toEqual([DONE, [{ player: "Mossfox", until: expect.any(Number), reason: "" }]]);
});

test("a plugin with a ban command of its own is not asked, for the lists neither", async () => {
  const { as, start, game, put, rows, parts } = await filled();
  game.plugins = true;
  put([fox], "whitelist.json");
  await start();
  const mira = await as("mira");
  expect([await mira.ban("Mossfox", { reason: "a" }), mira.banned(), mira.seen().whitelist, game.listed]).toEqual([DONE, ["Mossfox"], [], []]);
  expect([await mira.unban("Mossfox"), mira.banned(), game.ran]).toEqual([DONE, [], ["minecraft:ban Mossfox a", "minecraft:pardon Mossfox"]]);
  // An empty file counts only because the game says so too.
  await mira.ban("TinkerTom");
  game.list.clear();
  put([]);
  await parts.bans.look("survival");
  expect(rows()).toEqual([]);
});

test("what operators do in the game is taken over without the log, and Specula never lifts a ban of theirs", async () => {
  const { as, start, rows, log, parts, game, time, db, put } = await filled();
  await start();
  const mira = await as("mira");
  db.prepare("INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', ?, 'TinkerTom', 0)").run(TOM);
  await mira.ban("Mossfox", { lasts: HOUR });
  game.run("ban TinkerTom rude");
  await parts.bans.look("survival");
  expect([mira.seen().banned.map(({ player, until }) => [player, until]), mira.seen().requests, log().length]).toEqual([[["TinkerTom", null], ["Mossfox", expect.any(Number)]], [], 1]);
  // Lifted and banned anew by an operator: only the time goes.
  game.run("pardon Mossfox");
  game.run("ban Mossfox for good");
  time.ahead = 2 * HOUR;
  game.ran.length = 0;
  await parts.bans.look("survival");
  expect([rows(), mira.seen().banned[0], game.ran, log().length]).toEqual([["Mossfox", "TinkerTom"], { player: "Mossfox", until: null, reason: "for good" }, [], 1]);
  // Lifted by an operator before its end.
  await mira.ban("lena_baut", { lasts: HOUR });
  game.run("pardon lena_baut");
  await parts.bans.look("survival");
  time.ahead = 4 * HOUR;
  await parts.bans.look("survival");
  expect([rows(), log().filter((line) => line.startsWith("banEnded"))]).toEqual([["Mossfox", "TinkerTom"], []]);
  // A plugin wrote an end: it is shown, and over when the game says so too.
  put([op(fox, "p", { expires: "2027-06-01 00:00:00 +0000" })]);
  await parts.bans.look("survival");
  expect(mira.seen().banned).toEqual([{ player: "Mossfox", until: Date.UTC(2027, 5, 1), reason: "p" }]);
  put([op(fox, "p", { expires: "2026-12-02 00:00:00 +0000" })]);
  await parts.bans.look("survival");
  expect(rows()).toEqual([]);
  // The last one, and the game says so too. Older versions write their own text for no reason.
  put([op(tom, "Banned by an operator.")]);
  await parts.bans.look("survival");
  expect(mira.seen().banned).toEqual([{ player: "TinkerTom", until: null, reason: "" }]);
  game.list.clear();
  put([]);
  await parts.bans.look("survival");
  expect(rows()).toEqual([]);
});

test("a file that is missing, empty or broken lifts no ban and is whole again before the next start", async () => {
  const { as, start, stop, put, rows, parts, file, pathOf, game, said, log } = await filled();
  const mira = await as("mira");
  await mira.ban("Mossfox", { lasts: HOUR, reason: "a" });
  await mira.ban("TinkerTom");
  const whole = file();
  for (const wrong of [null, "", "[]", "{", '[{"uuid":7,"name":"x"}]']) {
    if (wrong === null) rmSync(pathOf());
    else put(wrong);
    await parts.bans.look("survival");
    expect([wrong, rows().length]).toEqual([wrong, 2]);
    await start();
    expect([wrong, file(), game.list.size, game.broke]).toEqual([wrong, whole, 2, false]);
    // Emptied under a server that still has both.
    put("[]");
    await parts.bans.look("survival");
    expect(rows().length).toBe(2);
    await stop();
  }
  expect(said.flatMap((line) => /^Bans of survival: the list was (\w+)\. .* with 2 bans\.$/.exec(line)?.[1] ?? [])).toEqual(["missing", "broken", "empty", "broken", "broken"]);
  expect(readFileSync(pathOf("banned-players.broken.json"), "utf8")).toBe('[{"uuid":7,"name":"x"}]');
  expect([log().length, mira.seen().banned.find(({ player }) => player === "Mossfox")?.until]).toEqual([2, expect.any(Number)]);
  // Without any ban a broken one would keep the server off for good.
  await mira.unban("Mossfox");
  await mira.unban("TinkerTom");
  put("{");
  await start();
  expect([file(), game.broke]).toEqual([[], false]);
});

test("a list that only the game reads stays as it is, also with bans that Specula knows", async () => {
  const { as, start, stop, go, put, pathOf, game, rows, said } = await filled();
  const mira = await as("mira");
  await mira.ban("Mossfox");
  const text = () => readFileSync(pathOf(), "utf8");
  for (const list of [Array.from({ length: 10_001 }, (_, i) => op(player(i))), [op(fox), op(tom, "b", { created: "2027-1-1 1:2:3 +0000" })], [op(lena, "x".repeat(5_000_000))]]) {
    put(list);
    const was = text();
    expect([await mira.ban("TinkerTom"), await mira.unban("Mossfox")]).toEqual(Array(2).fill(refused(503, "notTaken")));
    go();
    await expect.poll(() => game.list.size, { timeout: 4000 }).toBe(list.length);
    await start().catch(() => {});
    expect([text() === was, existsSync(pathOf("banned-players.broken.json")), rows()]).toEqual([true, false, ["Mossfox"]]);
    await stop();
  }
  expect(said.filter((line) => line.includes("It stays as it is, and the game uses it")).length).toBe(3);
}, 20_000);

test("a broken list over 1 MB has its copy, and one nobody knows is never written over: the server stays off", async () => {
  const half = JSON.stringify(Array.from({ length: 7000 }, (_, i) => op(player(i)))).slice(0, -1);
  expect(half.length).toBeGreaterThan(1_000_000);
  const { as, start, put, pathOf, file } = await filled();
  await (await as("mira")).ban("Mossfox");
  put(half);
  await start();
  expect([file().map(({ name }) => name), readFileSync(pathOf("banned-players.broken.json"), "utf8") === half]).toEqual([["Mossfox"], true]);
  // Something in the place of the copy.
  const blocked = await filled();
  const page = await blocked.as("mira");
  await page.ban("Mossfox");
  mkdirSync(blocked.pathOf("banned-players.broken.json"));
  blocked.put(half);
  expect([await page.ban("TinkerTom"), readFileSync(blocked.pathOf(), "utf8") === half, blocked.rows()]).toEqual([refused(503, "notTaken"), true, ["Mossfox"]]);
  const other = await filled();
  await other.parts.bans.look("survival");
  other.put(half);
  const otherPage = await other.as("mira");
  expect(await otherPage.ban("Mossfox")).toEqual(refused(503, "notTaken"));
  // Someone puts the right list back, with the same ban in it.
  other.put([op(fox, "", { source: "Rcon", reason: undefined })]);
  await other.parts.bans.look("survival");
  expect([other.file().length, other.rows()]).toEqual([1, ["Mossfox"]]);
  await otherPage.unban("Mossfox");
  other.put(half);
  other.go();
  await expect.poll(() => other.db.prepare("SELECT trouble FROM servers WHERE id = 'survival'").pluck().get(), { timeout: 4000 }).toBe("failed");
  expect([readFileSync(other.pathOf(), "utf8") === half, other.rows(), other.said.some((line) => line.includes("Specula knows no ban of it"))]).toEqual([true, [], true]);
});

(process.platform === "win32" ? test.skip : test)("a link in place of the list is neither read nor written over", async () => {
  const { as, go, put, pathOf, rows, db } = await filled();
  const mira = await as("mira");
  await mira.ban("Mossfox");
  put([op(tom)], "other.json");
  rmSync(pathOf());
  symlinkSync(pathOf("other.json"), pathOf());
  expect([await mira.ban("TinkerTom"), rows()]).toEqual([refused(503, "notTaken"), ["Mossfox"]]);
  go();
  await expect.poll(() => db.prepare("SELECT trouble FROM servers WHERE id = 'survival'").pluck().get(), { timeout: 4000 }).toBe("failed");
  expect([lstatSync(pathOf()).isSymbolicLink(), JSON.parse(readFileSync(pathOf("other.json"), "utf8"))]).toEqual([true, [op(tom)]]);
});

test("a date far away or a list that got too long stops neither a ban nor a start", async () => {
  const { as, start, stop, put, file, rows, time, parts, db } = await filled();
  const mira = await as("mira");
  put([op(lena, "x", { created: "9999-12-31 23:59:59 -2359" })]);
  expect([await mira.ban("Mossfox", { lasts: HOUR }), file().length]).toEqual([DONE, 2]);
  time.ahead = 2 * HOUR;
  await start();
  expect(rows()).toEqual(["lena_baut"]);
  await stop();
  // Short enough to be read, too long once each field has its own line.
  put([op(lena), ...Array.from({ length: 4999 }, (_, i) => op(player(i), "x".repeat(820)))]);
  await parts.bans.look("survival");
  expect([rows().length, await mira.unban("lena_baut")]).toEqual([5000, refused(409, "full")]);
  db.prepare("UPDATE bans SET until = 1 WHERE uuid = ?").run(LENA);
  await start();
  expect([file().length, rows().includes("lena_baut")]).toEqual([4999, false]);
}, 20_000);

test("a list that cannot be written right before a start keeps the server off: it would let everyone in", async () => {
  const { as, go, pathOf, stateIs, db } = await filled();
  await (await as("mira")).ban("Mossfox");
  rmSync(pathOf());
  mkdirSync(pathOf());
  go();
  await expect.poll(() => db.prepare("SELECT trouble FROM servers WHERE id = 'survival'").pluck().get(), { timeout: 4000 }).toBe("failed");
  await stateIs("offline");
});

test("what someone writes between the read and the write stays, and a file that never rests ends in a refusal", async () => {
  const { as, put, rows, file, log, parts, tries } = await filled();
  const mira = await as("mira");
  put([op(tom)]);
  meanwhile.push(() => put([op(tom), op(lena)]));
  expect([await mira.ban("Mossfox"), rows(), file().length]).toEqual([DONE, ["lena_baut", "Mossfox", "TinkerTom"], 3]);
  await mira.unban("Mossfox");
  let n = 0;
  meanwhile.push(...Array.from({ length: 3 }, () => () => put([op(tom, `${++n}`)])));
  const count = log().length;
  expect(await mira.ban("Mossfox")).toEqual(refused(503, "busy"));
  await parts.bans.look("survival");
  expect([n, rows(), file().length, log().length, tries()]).toEqual([3, ["TinkerTom"], 1, count, 0]);
});

test("Specula ends in the middle of a ban: after its start there is none, in the game and in the list, or the one from before", async () => {
  const all = await filled();
  const { as, start, db, game, file, rows, again, tries, log } = all;
  await start();
  const mira = await as("mira");
  await mira.ban("TinkerTom", { lasts: HOUR, reason: "old" });
  const until = db.prepare("SELECT until FROM bans WHERE uuid = ?").pluck().get(TOM);
  // The command ran, and the change after it never came. The second one ended between its two commands.
  db.prepare("INSERT INTO banTries VALUES ('survival', ?, 'half'), ('survival', ?, 'new')").run(FOX, TOM);
  game.run("ban Mossfox half");
  game.run("pardon TinkerTom");
  expect(file().map(({ name }) => name)).toEqual(["Mossfox"]);
  const next = again();
  await expect.poll(tries, { timeout: 4000 }).toBe(0);
  expect([file().map(({ name, reason }) => [name, reason]), rows(), db.prepare("SELECT until FROM bans").pluck().all(), log().length]).toEqual([[["TinkerTom", "old"]], ["TinkerTom"], [until], 1]);
  next.control.close();
  next.bans.close();
});

test("Specula ends in the middle of a ban while the server is off", async () => {
  const { as, db, put, file, rows, again, tries } = await filled();
  await (await as("mira")).ban("TinkerTom", { lasts: HOUR });
  db.prepare("INSERT INTO banTries VALUES ('survival', ?, 'half')").run(FOX);
  put([...file(), op(fox, "half", { source: "Specula" })]);
  again();
  await expect.poll(tries, { timeout: 4000 }).toBe(0);
  expect([rows(), file().length]).toEqual([["TinkerTom"], 1]);
});

test("it looks by itself: at every change, also with the same size and time, and when a ban is over, but a broken file is read once a minute", async () => {
  const { as, put, rows, parts, pathOf, time, log } = await filled();
  await (await as("mira")).ban("Mossfox", { lasts: HOUR });
  void parts.bans.begin();
  put([op(tom)]);
  await expect.poll(rows).toEqual(["TinkerTom"]);
  const { size, mtime } = statSync(pathOf());
  put([op({ uuid: NEW, name: "Birkenrin" })]);
  utimesSync(pathOf(), mtime, mtime);
  expect(statSync(pathOf()).size).toBe(size);
  await expect.poll(rows).toEqual(["Birkenrin"]);
  await (await as("mira")).ban("lena_baut", { lasts: HOUR });
  await new Promise((done) => setTimeout(done, 100));
  time.ahead = 2 * HOUR;
  await expect.poll(rows).toEqual(["Birkenrin"]);
  expect(log().at(-1)).toBe('banEnded server {"player":"lena_baut"}');
  put("{");
  await new Promise((done) => setTimeout(done, 100));
  vi.mocked(readBans).mockClear();
  await new Promise((done) => setTimeout(done, 150));
  expect([rows(), vi.mocked(readBans).mock.calls.length]).toEqual([["Birkenrin"], 0]);
  put([]);
  await new Promise((done) => setTimeout(done, 100));
  expect(rows()).toEqual(["Birkenrin"]);
  put([op(tom)]);
  await expect.poll(rows).toEqual(["TinkerTom"]);
});

test("an operator who lifts a ban of Specula before the next look is seen, although the file is the same as at the last one", async () => {
  const { as, start, put, rows, parts, game, file, tries } = await filled({ lists: { ...LISTS, look: 300 } });
  put([]);
  await start();
  const mira = await as("mira");
  void parts.bans.begin();
  await new Promise((done) => setTimeout(done, 100));
  await mira.ban("Mossfox");
  game.run("pardon Mossfox");
  expect([file(), rows()]).toEqual([[], ["Mossfox"]]);
  await expect.poll(rows).toEqual([]);
  // The same after a look that banned again what broke off.
  await mira.ban("Mossfox");
  game.run("pardon Mossfox");
  parts.db.prepare("INSERT INTO banTries VALUES ('survival', ?, '')").run(FOX);
  await expect.poll(tries, { interval: 5 }).toBe(0);
  expect(file().length).toBe(1);
  game.run("pardon Mossfox");
  await expect.poll(rows, { timeout: 2000 }).toEqual([]);
});

test("a time that was up while Specula and the server were off or while only Specula was", async () => {
  const { as, start, file, rows, again, time, log } = await filled();
  await start();
  await (await as("mira")).ban("TinkerTom", { lasts: HOUR });
  time.ahead = 3 * HOUR;
  again();
  await expect.poll(rows, { timeout: 4000 }).toEqual([]);
  expect([file(), log().at(-1)]).toEqual([[], 'banEnded server {"player":"TinkerTom"}']);
});

test("one the game does not let free stays in the list, and is not tried again at once", async () => {
  const { as, start, rows, time, parts, game, log } = await filled();
  await start();
  await (await as("mira")).ban("TinkerTom", { lasts: HOUR });
  time.ahead = 3 * HOUR;
  game.how = "deaf";
  game.ran.length = 0;
  await parts.bans.look("survival");
  await parts.bans.look("survival");
  expect([rows(), game.ran, log().length]).toEqual([["TinkerTom"], ["pardon TinkerTom"], 1]);
});

test("a whitelist that does not follow takes nothing off the ban", async () => {
  const { as, start, put, rows, game, said, log } = await filled();
  put([fox], "whitelist.json");
  await start();
  const mira = await as("mira");
  game.deafTo = /^whitelist/;
  expect([await mira.ban("Mossfox"), rows(), mira.seen().whitelist, log().length]).toEqual([DONE, ["Mossfox"], ["Mossfox"], 1]);
  expect(said.filter((line) => line.includes("stays on the whitelist")).length).toBe(1);
});

test("a ban that was meant for Discord too says that it did not work there, and the one in the game counts", async () => {
  const { as, log } = await filled();
  const mira = await as("mira");
  const inDiscord = { name: "mo.ss", server: "Moss" };
  await mira.ban("Mossfox", { inDiscord, lasts: HOUR });
  expect([mira.seen().banned, log()[0].includes("discord")]).toEqual([[{ player: "Mossfox", until: expect.any(Number), reason: "", discord: "failed" }], false]);
  await mira.ban("TinkerTom");
  expect(mira.seen().banned.find(({ player }) => player === "TinkerTom")).not.toHaveProperty("discord");
  await mira.ban("TinkerTom", { inDiscord });
  expect([mira.seen().banned.find(({ player }) => player === "TinkerTom")?.discord, log().length]).toEqual(["failed", 2]);
});

test("who is banned cannot ask to join, under another name neither once the id is known", async () => {
  const { as, parts, db } = await filled();
  db.prepare("INSERT INTO settings VALUES ('survival', 'discord', ?)").run(JSON.stringify(DEFAULT_SERVER_DISCORD));
  await (await as("mira")).ban("Mossfox");
  db.prepare("INSERT INTO whitelist VALUES ('survival', ?, 'TinkerTom')").run(TOM);
  const problem = (player: { name: string; uuid?: string } | null, server = "survival") => nameProblem(parts, { server }, player);
  expect([problem(null), problem({ name: "MOSSFOX" }), problem({ name: "Birke" }), problem({ name: "Birke", uuid: FOX }), problem({ name: "Neu", uuid: TOM }), problem({ name: "Birke", uuid: LENA }), problem({ name: "Mossfox", uuid: FOX }, "creative")]).toEqual([null, "refused", null, "refused", "listed", null, null]);
  // Someone else who has one of these names today is someone else.
  expect([problem({ name: "Mossfox", uuid: NEW }), problem({ name: "TinkerTom", uuid: NEW }), problem({ name: "TinkerTom" })]).toEqual([null, null, "listed"]);
});

test("a ban also closes what the person in Discord behind the player asks for, and nothing of anyone else", async () => {
  const { as, start, game, parts, db } = await filled();
  await start();
  const mira = await as("mira");
  db.prepare("INSERT INTO discordNames VALUES ('survival', ?, 'Mossfox', '1', 'mo.ss'), ('survival', ?, 'TinkerTom', '2', 'tom'), ('creative', ?, 'Mossfox', '3', 'else')").run(FOX, TOM, FOX);
  db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', @LENA, 'lena_baut', '1', 'new.name', 0), ('survival', @LENA, 'lena_baut', '2', 'tom', 0), ('survival', @LENA, 'lena_baut', '3', 'mo.ss', 0), ('survival', @LENA, 'lena_baut', NULL, NULL, 0), ('creative', @LENA, 'lena_baut', '1', 'mo.ss', 0)").run({ LENA });
  const open = () => db.prepare("SELECT server || ' ' || coalesce(discordId, 'link') FROM joinRequests ORDER BY id").pluck().all();
  expect([await mira.ban("Mossfox"), open()]).toEqual([DONE, ["survival 2", "survival 3", "survival link", "creative 1"]]);
  game.run("ban TinkerTom", "Server");
  await parts.bans.look("survival");
  expect([open(), mira.seen().requests.length]).toEqual([["survival 3", "survival link", "creative 1"], 2]);
});

/** Requests from Discord and what the bot has to say about them. */
function told({ db, time }: Pick<Awaited<ReturnType<typeof filled>>, "db" | "time">, page: { call(method: "POST", url: string, body: object): Promise<unknown> }) {
  for (const server of ["survival", "creative"]) db.prepare("INSERT INTO settings VALUES (?, 'discord', ?)").run(server, JSON.stringify({ ...DEFAULT_SERVER_DISCORD, guild: "1".repeat(18) }));
  const ask = (who: string, { uuid, name }: typeof fox, server = "survival") =>
    String(db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES (?, ?, ?, ?, 'mo.ss', 0)").run(server, uuid, name, who).lastInsertRowid);
  return {
    ask,
    answer: (accept: boolean, ...asked: Parameters<typeof ask>) => page.call("POST", `/api/servers/${asked[2] ?? "survival"}/requests/${ask(...asked)}`, { accept }),
    /** What goes out now, and how many are kept. */
    says: () => [messagesNow(db, Date.now() + time.ahead).map((one) => `${one.discordId} ${one.accepted ? "in" : "declined"} ${one.player} ${one.server}`), db.prepare("SELECT count(*) FROM playerMessages").pluck().get()],
  };
}

test("a ban makes no message, and those that wait for the player or for who in Discord is behind them are gone for good", async () => {
  const all = await filled();
  const { as, start, game, parts, time } = all;
  await start();
  const mira = await as("mira");
  const { ask, answer, says } = told(all, await as("adam"));
  ask("2", { ...fox, name: "OldFox" });
  expect([await answer(true, "1", fox), await answer(false, "3", tom), await answer(false, "1", lena, "creative")]).toEqual([DONE, DONE, DONE]);
  const others = ["3 declined TinkerTom survival", "1 declined lena_baut creative"];
  expect(says()).toEqual([["1 in Mossfox survival", "2 in Mossfox survival", ...others], 4]);
  // They stay on the whitelist during this one.
  expect([await mira.ban("Mossfox", { lasts: HOUR }), says()]).toEqual([DONE, [others, 2]]);
  expect([await mira.unban("Mossfox"), says()]).toEqual([DONE, [others, 2]]);

  // Banned in the game, as the player they came in as, while they hear of another one.
  expect([await answer(false, "1", tom), says()]).toEqual([DONE, [[...others, "1 declined TinkerTom survival"], 3]]);
  game.run("ban Mossfox", "Server");
  await parts.bans.look("survival");
  expect(says()).toEqual([others, 2]);
  game.run("pardon Mossfox");
  await parts.bans.look("survival");

  // Nobody answered these yet, and the ban ends by itself.
  ask("4", tom);
  ask("1", lena);
  expect([await mira.ban("TinkerTom", { lasts: HOUR }), await mira.ban("Mossfox", { lasts: HOUR }), says()]).toEqual([DONE, DONE, [others.slice(1), 1]]);
  time.ahead = 2 * HOUR;
  await parts.bans.look("survival");
  expect([mira.banned(), says()]).toEqual([[], [others.slice(1), 1]]);
});

test("nothing goes out to someone who is banned, also when it came into the list in that moment", async () => {
  const all = await filled();
  const { as, start, put, parts, db } = all;
  put([fox, lena], "whitelist.json");
  await start();
  const mira = await as("mira");
  const { says } = told(all, mira);
  db.prepare("INSERT INTO discordNames VALUES ('survival', ?, 'Mossfox', '1', 'mo.ss')").run(FOX);
  await mira.ban("Mossfox", { lasts: HOUR });
  const keep = db.prepare("INSERT INTO playerMessages (server, discordId, uuid, name, accepted, language, at) VALUES ('survival', ?, ?, ?, ?, 'en', ?)");
  for (const [who, { uuid, name }, accepted] of [["1", lena, 1], ["2", fox, 1], ["3", { ...fox, name: "Birke" }, 1], ["4", { uuid: NEW, name: "Mossfox" }, 0], ["5", lena, 1]] as const) keep.run(who, uuid, name, accepted, Date.now());
  // Who has that name today is someone else.
  const free = ["4 declined Mossfox survival", "5 in lena_baut survival"];
  expect(says()).toEqual([free, 5]);
  await parts.bans.look("survival");
  expect([await mira.unban("Mossfox"), says()]).toEqual([DONE, [free, 2]]);
});

test("who came by a link of the team reads that they are declined when a ban closes what they asked for, and in when the whitelist does", async () => {
  const { as, app, start, game, parts, db, put, time } = await filled();
  await start();
  const mira = await as("mira");
  const ask = (token: string, { uuid, name }: typeof fox) => {
    const { lastInsertRowid } = db.prepare("INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', ?, ?, 0)").run(uuid, name);
    db.prepare("INSERT INTO joinAnswers (tokenHash, server, request, uuid, name, at) VALUES (?, 'survival', ?, ?, ?, ?)").run(hashOf(token), lastInsertRowid, uuid, name, Date.now());
    return String(lastInsertRowid);
  };
  const says = async (token: string) => (await app.inject({ url: `/api/join/answer/${token}`, headers: { host: "localhost:8080" } })).json<{ status: string } | null>()?.status ?? null;
  const accept = (id: string) => mira.call("POST", `/api/servers/survival/requests/${id}`, { accept: true });
  ask("fox", fox);
  ask("tom", tom);
  const lenas = ask("lena", lena);
  expect([await mira.ban("Mossfox", { lasts: HOUR }), await says("fox"), await says("tom")]).toEqual([DONE, "declined", "waiting"]);
  // All of it or nothing, also when an operator did it in the game.
  db.exec("CREATE TRIGGER fails BEFORE UPDATE ON joinAnswers BEGIN SELECT RAISE(ABORT, 'full'); END");
  game.run("ban TinkerTom", "Server");
  await parts.bans.look("survival");
  expect([await says("tom"), mira.banned()]).toEqual(["waiting", ["Mossfox"]]);
  db.exec("DROP TRIGGER fails");
  await parts.bans.look("survival");
  expect([await says("tom"), mira.banned(), await says("lena")]).toEqual(["declined", ["TinkerTom", "Mossfox"], "waiting"]);

  expect([await accept(lenas), await says("lena")]).toEqual([DONE, "accepted"]);
  // While a ban lasts that is not true any more.
  expect([await mira.ban("lena_baut", { lasts: HOUR }), await says("lena")]).toEqual([DONE, null]);
  time.ahead = 2 * HOUR;
  await parts.bans.look("survival");
  expect([mira.banned(), await says("lena"), await says("fox")]).toEqual([["TinkerTom"], "accepted", "declined"]);
  expect([await mira.ban("lena_baut"), await says("lena"), await mira.unban("lena_baut"), await says("lena")]).toEqual([DONE, null, DONE, null]);
  // By hand and in the game.
  ask("hand", fox);
  ask("game", lena);
  expect([await mira.call("PUT", "/api/servers/survival/whitelist/Mossfox"), await says("hand")]).toEqual([DONE, "accepted"]);
  put([fox, lena], "whitelist.json");
  await parts.whitelist.look("survival");
  expect([await says("game"), await says("fox")]).toEqual(["accepted", "declined"]);
});

test("the Discord name of a banned player is shown under the name in the list of bans, and never for someone else with their old one", async () => {
  const { as, parts, db, put } = await filled();
  db.prepare("INSERT INTO discordNames VALUES ('survival', ?, 'Mossfox', '1', 'mo.ss'), ('survival', ?, 'TinkerTom', '2', 'tom')").run(FOX, TOM);
  const mira = await as("mira");
  put([op({ uuid: NEW, name: "mossfox" }), op({ uuid: TOM, name: "TomToday" })]);
  await parts.bans.look("survival");
  expect(mira.seen().discordNames).toEqual([{ player: "TomToday", discord: "tom" }]);
  put([fox], "whitelist.json");
  await parts.whitelist.look("survival");
  expect(mira.seen().discordNames).toEqual([{ player: "TomToday", discord: "tom" }, { player: "Mossfox", discord: "mo.ss" }]);
  // The same name on both lists is the one on the whitelist.
  put([op(fox)]);
  put([{ uuid: NEW, name: "Mossfox" }], "whitelist.json");
  await Promise.all([parts.bans.look("survival"), parts.whitelist.look("survival")]);
  expect(mira.seen().discordNames).toEqual([{ player: "TinkerTom", discord: "tom" }]);
});

test("whoever is accepted and banned at the same moment ends banned and not on the whitelist, in either order", async () => {
  for (const order of ["the accept waits for the game", "the accept comes with the ban command", "both at once, the ban first", "both at once, the accept first"]) {
    const { as, start, game, db, rows, file, pathOf, tries } = await filled({ lists: { ...LISTS, most: 2000, waits: 5000 } });
    await start();
    const [mira, jonas] = [await as("mira"), await as("jonas")];
    const ask = (who: string, { uuid, name }: typeof fox) => String(db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', ?, ?, ?, 'mo.ss', 0)").run(uuid, name, who).lastInsertRowid);
    const accept = (id: string) => jonas.call("POST", `/api/servers/survival/requests/${id}`, { accept: true });
    const id = ask("1", fox);
    let answers: Promise<unknown[]>;
    if (order.startsWith("the accept waits")) {
      game.deafTo = /^whitelist/;
      const accepted = accept(id);
      await expect.poll(() => existsSync(pathOf("whitelist.json"))).toBe(true);
      answers = Promise.all([accepted, mira.ban("Mossfox")]);
      await expect.poll(() => existsSync(pathOf()) && file().length).toBe(1);
      game.deafTo = null;
      game.listed = ["Mossfox"];
      expect([order, (await answers)[0]]).toEqual([order, DONE]);
    } else if (order.startsWith("the accept comes")) {
      let accepted: Promise<unknown>;
      game.before = () => ((game.before = null), (accepted = accept(id)));
      answers = mira.ban("Mossfox").then(async (banned) => [await accepted, banned]);
    } else answers = Promise.all(order.endsWith("ban first") ? [mira.ban("Mossfox"), accept(id)].reverse() : [accept(id), mira.ban("Mossfox")]);
    const [accepted, banned] = await answers;
    expect([DONE, refused(409, "banned"), refused(410, "gone")]).toContainEqual(accepted);
    expect([order, banned, rows(), file().map(({ uuid }) => uuid), tries()]).toEqual([order, DONE, ["Mossfox"], [FOX], 0]);
    expect([order, db.prepare("SELECT name FROM whitelist").all(), game.listed, mira.seen().whitelist, mira.seen().requests, db.prepare("SELECT id FROM joinRequests").all()]).toEqual([order, [], [], [], [], []]);
    // And nobody gets in after it, neither the player nor who came in with them.
    expect([order, await accept(ask("2", { ...fox, name: "Birke" }))]).toEqual([order, refused(410, "gone")]);
    if (db.prepare("SELECT 1 FROM discordNames").get()) expect([order, await accept(ask("1", lena))]).toEqual([order, refused(410, "gone")]);
  }
}, 20_000);

test("a server removed meanwhile gets nothing back", async () => {
  const { as, start, game, db, rows, tries, log } = await filled();
  await start();
  const mira = await as("mira");
  game.how = "dead";
  const ban = mira.ban("Mossfox");
  await expect.poll(() => game.ran.length).toBe(1);
  db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'; DELETE FROM banTries");
  game.run("ban Mossfox");
  expect([await ban, rows(), tries(), log()]).toEqual([DONE, [], 0, []]);
});

test("ten thousand bans: the pages get the newest, every one can be lifted, and no event is too large", async () => {
  const { as, put, rows, parts, file } = await filled();
  const mira = await as("mira");
  put(Array.from({ length: 10_000 }, (_, i) => op(player(i), "\u{1f98a}".repeat(60), { created: `2026-${String(1 + (i % 12)).padStart(2, "0")}-01 10:00:00 +0100` })));
  await parts.bans.look("survival");
  expect([rows().length, mira.banned().length]).toEqual([10_000, 1000]);
  expect(Buffer.byteLength(JSON.stringify(mira.seen()))).toBeLessThan(700_000);
  expect(mira.banned()).not.toContain("player_0");
  expect(await mira.unban("player_0")).toEqual(DONE);
  expect([await mira.ban("Mossfox"), file().length]).toEqual([DONE, 10_000]);
  expect(await mira.ban("TinkerTom")).toEqual(refused(409, "full"));
}, 20_000);

test("half a character in a reason or a source is no change at each look", async () => {
  const { as, put, parts } = await filled();
  const mira = await as("mira");
  const half = op(lena, "bad \ud800", { source: "\udc00mod" });
  put([half]);
  await parts.bans.look("survival");
  await expect.poll(() => mira.banned()).toEqual(["lena_baut"]);
  const before = mira.stream.heard().length;
  for (let i = 0; i < 3; i++) await parts.bans.look("survival");
  put([half, op(tom)]);
  await parts.bans.look("survival");
  await expect.poll(() => mira.banned().length).toBe(2);
  expect(mira.stream.heard().length).toBe(before + 1);
});

test("whoever was banned in the game a moment ago does not come onto the whitelist: not by an accept, by hand, or by Undo", async () => {
  const { as, start, put, file, game, db } = await filled();
  db.prepare("INSERT INTO settings (server, section, value) VALUES ('survival', 'discord', ?)").run(JSON.stringify({ ...DEFAULT_SERVER_DISCORD, guild: "100000000000000001", joins: true }));
  const mira = await as("mira");
  const ask = ({ uuid, name }: typeof fox) => String(db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', ?, ?, '1', 'mo.ss', ?)").run(uuid, name, Date.now()).lastInsertRowid);
  const answer = (id: string, accept: boolean) => mira.call("POST", `/api/servers/survival/requests/${id}`, { accept });
  const byHand = (name: string, more = "") => mira.call("PUT", `/api/servers/survival/whitelist/${name}${more}`);
  const listed = () => db.prepare("SELECT name FROM whitelist ORDER BY name").pluck().all();
  const free = () => (put([]), db.exec("DELETE FROM bans"));
  for (const on of [false, true]) {
    if (on) await start();
    const ban = (who: typeof fox) => (on ? void game.run(`ban ${who.name}`, "Server") : put([op(who)]));
    const id = ask(fox);
    ban(fox);
    expect([on, await answer(id, true), listed(), messagesNow(db, Date.now())]).toEqual([on, refused(410, "gone"), [], []]);
    expect([on, file().length, mira.banned(), mira.seen().requests]).toEqual([on, 1, ["Mossfox"], []]);
    expect([await byHand("TinkerTom"), await mira.call("DELETE", "/api/servers/survival/whitelist/TinkerTom")]).toEqual([DONE, DONE]);
    ban(tom);
    // So nothing is even tried.
    game.deafTo = /^whitelist/;
    expect([on, await byHand("TinkerTom"), await byHand("TinkerTom", "?back=1"), listed()]).toEqual([on, refused(409, "banned"), refused(409, "banned"), []]);
    game.deafTo = null;
    if (!on) free();
  }
  expect(db.prepare("SELECT kind FROM activity WHERE kind = 'accepted'").all()).toEqual([]);
});

test("whoever is on the whitelist and was banned in the game a moment ago does not hear that they are in", async () => {
  for (const how of ["declined", "by hand"]) {
    const { as, put, db } = await filled();
    db.prepare("INSERT INTO settings (server, section, value) VALUES ('survival', 'discord', ?)").run(JSON.stringify({ ...DEFAULT_SERVER_DISCORD, guild: "100000000000000001", joins: true }));
    const mira = await as("mira");
    // As after an end of Specula in the middle of an accept.
    db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES ('survival', ?, 'Mossfox')").run(FOX);
    put([fox], "whitelist.json");
    const id = db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', ?, 'Mossfox', '1', 'mo.ss', ?)").run(FOX, Date.now()).lastInsertRowid;
    put([op(fox)]);
    expect([how, await (how === "declined" ? mira.call("POST", `/api/servers/survival/requests/${id}`, { accept: false }) : mira.call("PUT", "/api/servers/survival/whitelist/Mossfox"))]).toEqual([how, how === "declined" ? refused(410, "gone") : DONE]);
    expect([how, db.prepare("SELECT count(*) FROM playerMessages").pluck().get(), db.prepare("SELECT count(*) FROM joinRequests").pluck().get()]).toEqual([how, 0, 0]);
  }
});

test("a ban that comes while the game puts someone on the whitelist by hand counts", async () => {
  const { as, start, game, db, pathOf, log } = await filled({ lists: { ...LISTS, most: 2000, waits: 5000 } });
  await start();
  const mira = await as("mira");
  game.deafTo = /^whitelist/;
  const added = mira.call("PUT", "/api/servers/survival/whitelist/Mossfox");
  await expect.poll(() => existsSync(pathOf("whitelist.json"))).toBe(true);
  db.prepare("INSERT INTO bans (server, uuid, name, source, created) VALUES ('survival', ?, 'Mossfox', 'Server', 0)").run(FOX);
  game.deafTo = null;
  game.listed = ["Mossfox"];
  expect([await added, db.prepare("SELECT name FROM whitelist").all(), log()]).toEqual([refused(409, "banned"), [], []]);
});

test("a ban in the game counts while an accept or a player added by hand waits for the whitelist, and while the game is asked", async () => {
  for (const when of ["waits", "asked"]) for (const how of ["accept", "accept of someone who asks again meanwhile", "by hand", "accept of someone with a banned player", "accept of someone on the list"]) {
    const isOn = how.endsWith("on the list");
    // That one never asks the game, and before its turn a request that went is gone.
    if ((isOn && when === "asked") || (how.endsWith("meanwhile") && when === "waits")) continue;
    const { as, start, game, db, put, pathOf } = await filled({ lists: { ...LISTS, most: 2000, waits: 5000 } });
    db.prepare("INSERT INTO settings (server, section, value) VALUES ('survival', 'discord', ?)").run(JSON.stringify({ ...DEFAULT_SERVER_DISCORD, guild: "100000000000000001", joins: true }));
    db.prepare("INSERT INTO discordNames (server, uuid, name, discordId, discordName) VALUES ('survival', ?, 'TinkerTom', '1', 'mo.ss')").run(TOM);
    if (isOn) {
      put([fox], "whitelist.json");
      db.prepare("INSERT INTO whitelist (server, uuid, name) VALUES ('survival', ?, 'Mossfox')").run(FOX);
    }
    await start();
    const mira = await as("mira");
    const id = db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, at) VALUES ('survival', ?, 'Mossfox', '1', 'mo.ss', ?)").run(FOX, Date.now()).lastInsertRowid;
    const listed = () => db.prepare("SELECT name FROM whitelist").pluck().all();
    const add = (name: string) => mira.call("PUT", `/api/servers/survival/whitelist/${name}`);
    const work = () => (how === "by hand" ? add("Mossfox") : mira.call("POST", `/api/servers/survival/requests/${id}`, { accept: true }));
    game.deafTo = /^whitelist/;
    const other = when === "waits" ? add("lena_baut") : null;
    if (other) await expect.poll(() => existsSync(pathOf("whitelist.json")) && readFileSync(pathOf("whitelist.json"), "utf8")).toContain("lena_baut");
    const reads = vi.mocked(readBans).mock.calls.length;
    const answer = work();
    if (other) {
      // The read before its turn is over.
      await expect.poll(() => vi.mocked(readBans).mock.calls.length).toBeGreaterThan(reads);
      await new Promise((done) => setTimeout(done, 100));
    } else await expect.poll(() => existsSync(pathOf("whitelist.json"))).toBe(true);
    if (how.endsWith("meanwhile")) db.prepare("UPDATE joinRequests SET id = id + 1").run();
    game.run(how.endsWith("banned player") ? "ban TinkerTom" : "ban Mossfox", "Server");
    game.deafTo = null;
    game.run("whitelist reload");
    const kept = [...(other ? ["lena_baut"] : []), ...(isOn ? ["Mossfox"] : [])].sort();
    expect([when, how, await answer, await other]).toEqual([when, how, refused(409, "banned"), other && DONE]);
    expect([when, how, listed().sort(), JSON.parse(readFileSync(pathOf("whitelist.json"), "utf8")).map((one: Entry) => one.name).sort(), messagesNow(db, Date.now())]).toEqual([when, how, kept, kept, []]);
    await expect.poll(() => [...game.listed].sort()).toEqual(kept);
  }
}, 20_000);

test("many answers at once read the bans once, and one for a request that is not there never does, so a ban gets its turn", async () => {
  const { as, put, db, parts } = await filled();
  const [mira, jonas] = [await as("mira"), await as("jonas")];
  const id = String(db.prepare("INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', ?, 'Mossfox', ?)").run(FOX, Date.now()).lastInsertRowid);
  put([op(tom)]);
  await parts.bans.look("survival");
  const reads = vi.mocked(readBans).mock.calls;
  const decline = (request: string) => jonas.call("POST", `/api/servers/survival/requests/${request}`, { accept: false });
  const many = async (request: string) => {
    const before = reads.length;
    const answers = await Promise.all(Array.from({ length: 30 }, () => decline(request)));
    return [answers.map((one) => (one as unknown[])[0]).sort().slice(0, 2), reads.length - before] as const;
  };
  expect(await many("99999")).toEqual([[410, 410], 0]);
  const [answers, count] = await many(id);
  expect(answers).toEqual([204, 410]);
  // One that runs, one that waits, maybe one right after it.
  expect(count).toBeLessThan(5);
  // The next one reads again.
  put([op(tom), op(fox)]);
  expect(await mira.call("PUT", "/api/servers/survival/whitelist/Mossfox")).toEqual(refused(409, "banned"));
});

test("an accept after a ban waits for it, also when others wait for the list of bans already", async () => {
  const { as, start, game, db } = await filled({ lists: { ...LISTS, most: 1000, waits: 5000 } });
  await start();
  const [mira, jonas] = [await as("mira"), await as("jonas")];
  const ask = ({ uuid, name }: typeof fox) => db.prepare("INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', ?, ?, ?)").run(uuid, name, Date.now()).lastInsertRowid;
  const answer = (id: unknown, accept: boolean) => jonas.call("POST", `/api/servers/survival/requests/${id}`, { accept });
  const [first, second] = [ask(fox), ask(tom)];
  const soon = () => new Promise((done) => setTimeout(done, 50));
  game.deafTo = /^ban lena/;
  // The game takes a moment for the second ban.
  game.before = () => void (game.ran.filter((one) => one.startsWith("ban TinkerTom")).length === 1 && (game.lost = Array(10).fill("That player does not exist")));
  const holds = mira.ban("lena_baut");
  await expect.poll(() => game.ran.length).toBe(1);
  const declined = answer(first, false);
  await soon();
  const banned = mira.ban("TinkerTom", { lasts: HOUR });
  await soon();
  expect([await answer(second, true), await holds, await declined, await banned]).toEqual([refused(410, "gone"), refused(503, "notTaken"), DONE, DONE]);
  expect(db.prepare("SELECT name FROM whitelist").all()).toEqual([]);
});

test("a ban read for an accept and lifted in the game before the next look is gone there too", async () => {
  const { as, put, parts, rows } = await filled();
  const mira = await as("mira");
  put([op(tom)]);
  await parts.bans.look("survival");
  put([op(tom), op(fox)]);
  expect(await mira.call("PUT", "/api/servers/survival/whitelist/Mossfox")).toEqual(refused(409, "banned"));
  put([op(tom)]);
  void parts.bans.begin();
  await expect.poll(rows).toEqual(["TinkerTom"]);
});

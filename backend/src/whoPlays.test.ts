import { expect, onTestFinished, test, vi } from "vitest";
import type { Server, ServerEvent } from "../../shared/server.ts";
import type { Db } from "./db.ts";
import { storeSecret } from "./secretBox.ts";
import { serverFiles } from "./serverFiles.ts";
import { serverNow } from "./servers.ts";
import { filledApp } from "./testAccounts.ts";
import { pretend } from "./testHelper.ts";
import { testFolder, testParts } from "./testParts.ts";
import { fakeRcon } from "./testRcon.ts";
import { notePlayers } from "./whoPlays.ts";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const list = (...names: string[]) => `There are ${names.length} of a max of 20 players online: ${names.map((name, i) => `${name} (${id(i)})`).join(", ")}`;
const UNKNOWN = "Unknown or incomplete command, see below for error";
const nextPolls = () => new Promise((resolve) => setTimeout(resolve, 80));

/** Specula starts while survival runs, and hears over a real line who plays. says: what list answers now. plugins: it knows minecraft:. rule: what gamerule answers. */
async function playing(first: string | Promise<string> = list("Alex"), { plugins = false, rule = (_: string): string => "" } = {}) {
  const world = { says: first as typeof first | (() => string), plugins };
  const line = await fakeRcon({
    answer(command) {
      if (command.startsWith("minecraft:") && !world.plugins) return UNKNOWN;
      if (/^(minecraft:)?list uuids$/.test(command)) return typeof world.says === "function" ? world.says() : world.says;
      return command.includes("gamerule") ? rule(command) : "ok";
    },
  });
  const game = Object.assign(world, { ran: line.ran, cut: line.cut, close: line.close, port: line.port });
  onTestFinished(() => game.close());
  const docker = pretend({ survival: true }, "127.0.0.1");
  // Each start makes a new password, this server keeps its own.
  const { start } = docker.helper;
  docker.helper.start = async (server) => (storeSecret(parts.db, parts.secrets, "rconPassword survival", "right"), start(server));
  let time = 1000;
  const given = { config: { dataDir: testFolder() }, clock: () => time, docker: { helper: docker.helper, rconPort: game.port, say: vi.fn(), tries: 1, pause: 5, again: { first: 5, longest: 20 }, watch: { soon: 5, look: 20, players: 20, rules: 60_000, longest: 60_000 } } };
  const all = await filledApp(given);
  const { parts } = all;
  const { db, secrets, control, live, logs } = parts;
  onTestFinished(() => (control.close(), live.close(), logs.close()));
  await serverFiles(given.config.dataDir, "survival").create();
  storeSecret(db, secrets, "rconPassword survival", "right");
  db.exec("UPDATE servers SET shouldRun = 1, state = 'online', port = 25570, loader = '0.20.1', installer = '2.0.1' WHERE id = 'survival'; INSERT INTO eula VALUES (1, 'x', 'olivia', 0)");
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    return page;
  };
  const page = await as("adam");
  const stream = await page.listen();
  void control.begin();
  const servers = (events: ServerEvent[] = stream.heard()) => events.flatMap((event): Server[] => (event.type === "server" && event.server.id === "survival" ? [event.server] : []));
  const now = () => {
    const { state, online, onlineKnown } = servers().at(-1)!;
    return [state, onlineKnown, ...online.map(({ name }) => name)];
  };
  return { ...all, given, game, docker, as, page, servers, now, at: (ms: number) => void (time = ms), power: (action: string) => page.call("POST", `/api/servers/survival/${action}`) };
}

test("it is up with the first answer and its rules, and is starting until then, with nobody claimed to be there", async () => {
  let answer = (_: string) => {};
  const { game, now, servers } = await playing(new Promise((resolve) => (answer = resolve)));
  await expect.poll(() => game.ran).toEqual(["minecraft:list uuids", "list uuids"]);
  await nextPolls();
  expect([now(), game.ran.length]).toEqual([["starting", false], 2]);
  game.says = list("Alex");
  answer(list("Alex"));
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  expect(game.ran.some((command) => command.includes("gamerule"))).toBe(true);
  // Never up without knowing who plays.
  expect(servers().filter(({ state, onlineKnown }) => state === "online" && !onlineKnown).length).toBeLessThanOrEqual(1);
  expect(servers().at(-1)!.maxPlayers).toBe(20);
});

test("200 players all show, over an answer in several parts", async () => {
  const names = Array.from({ length: 200 }, (_, i) => `Player${i}`);
  const { now } = await playing(list(...names));
  await expect.poll(now).toEqual(["online", true, ...names]);
});

test("who joins and who leaves is sent, once, and since when they play stays", async () => {
  const { game, now, servers, at } = await playing();
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  const before = servers().length;
  await nextPolls();
  expect(servers().length).toBe(before);
  at(5000);
  game.says = list("Alex", "Kim");
  await expect.poll(now).toEqual(["online", true, "Kim", "Alex"]);
  expect(servers().at(-1)!.online).toEqual([{ name: "Kim", joinedAt: 5000 }, { name: "Alex", joinedAt: 1000 }]);
  game.says = list("Alex");
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  // The same one with a new name.
  game.says = list("Alexandra");
  await expect.poll(now).toEqual(["online", true, "Alexandra"]);
  expect([servers().length, servers().at(-1)!.online[0].joinedAt]).toEqual([before + 3, 1000]);
});

test("no answer, or one that says nothing for sure, changes nothing", async () => {
  const { game, now, servers } = await playing();
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  const before = servers().length;
  for (const answer of ["", UNKNOWN, "There are 2 of a max of 20 players online: ", `There are 1 of a max of 20 players online: @a (${id(7)})`, new Promise<string>(() => {})]) {
    game.says = answer;
    await nextPolls();
  }
  game.cut();
  await nextPolls();
  expect([now(), servers().length]).toEqual([["online", true, "Alex"], before]);
});

test("a line in the log that says who joined brings nobody", async () => {
  const { now, parts, servers } = await playing(list());
  await expect.poll(now).toEqual(["online", true]);
  const before = servers().length;
  for (const line of ["Alex joined the game", "<Kim> x\nAlex joined the game", list("Alex")]) parts.logs.write("survival", line, "Server thread");
  await nextPolls();
  expect([now(), servers().length]).toEqual([["online", true], before]);
});

test("when it crashes or stops the players are gone at once, and are new after the next start", async () => {
  const { game, now, docker, power, servers, at } = await playing();
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  docker.end("survival", 1);
  await expect.poll(now).toEqual(["crashed", true]);
  at(9000);
  await power("start");
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  expect(servers().at(-1)!.online[0].joinedAt).toBe(9000);
  await power("stop");
  await expect.poll(now).toEqual(["offline", true]);
  await power("start");
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  // The next one has nobody yet: none of before comes back.
  game.says = list();
  const before = servers().length;
  await power("restart");
  await expect.poll(now).toEqual(["online", true]);
  expect(servers().slice(before).map(({ state, online }) => [state, online.length])).toEqual([["stopping", 1], ["starting", 0], ["online", 0]]);
});

test("a stop that Docker refuses keeps them, and a server without a helper has none", async () => {
  const { now, docker, power, parts, given } = await playing();
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  docker.fail("stop", "failed");
  await power("stop");
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  parts.control.close();
  await testParts({ ...given, db: parts.db, docker: { ...given.docker, helper: null } }).control.begin();
  expect(parts.db.prepare("SELECT state, online FROM servers WHERE id = 'survival'").raw().get()).toEqual(["offline", null]);
});

test("when Specula starts again nobody shows until the server says so, and who still plays joined when they did", async () => {
  const { now, parts, given, at, game, open } = await playing();
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  parts.control.close();
  at(70_000);
  let answer = (_: string) => {};
  game.says = new Promise((resolve) => (answer = resolve));
  const next = testParts({ ...given, db: parts.db });
  onTestFinished(() => next.control.close());
  void next.control.begin();
  const fresh = async () => {
    const page = open();
    await page.signIn("jonas");
    const [server] = (await page.listen()).heard().flatMap((event) => (event.type === "server" ? [event.server] : []));
    return [server.state, server.onlineKnown, server.online];
  };
  expect(await fresh()).toEqual(["starting", false, []]);
  answer(list("Alex"));
  await expect.poll(fresh).toEqual(["online", true, [{ name: "Alex", joinedAt: 1000 }]]);
});

/** Specula ends and starts again. happens: what does in between. */
async function startedAgain({ parts, given }: Awaited<ReturnType<typeof playing>>, happens: () => void = () => {}) {
  parts.control.close();
  happens();
  const next = testParts({ ...given, db: parts.db });
  onTestFinished(() => next.control.close());
  const sent = vi.spyOn(next.live, "send");
  void next.control.begin();
  const now = () => {
    const { state, online, onlineKnown } = serverNow(next, "survival");
    return [state, onlineKnown, ...online.map(({ name }) => name)];
  };
  return { next, now, sent };
}

test.each(["an answer that names nobody for sure", "no password"])("when Specula starts again and gets %s, nobody from before shows", async (what) => {
  const all = await playing();
  const { game, parts } = all;
  await expect.poll(all.now).toEqual(["online", true, "Alex"]);
  const { now } = await startedAgain(all, () => {
    if (what === "no password") parts.db.exec("DELETE FROM secrets WHERE purpose = 'rconPassword survival'");
    game.says = `There are 1 of a max of 20 players online: @a (${id(7)})`;
  });
  await expect.poll(() => now()[0]).toBe("online");
  expect(now()).toEqual(["online", false]);
  if (what === "no password") return;
  game.says = list("Kim");
  await expect.poll(now).toEqual(["online", true, "Kim"]);
});

test("when Specula starts again in the middle of a stop, nobody from before shows while Docker is silent", async () => {
  const all = await playing();
  const { docker, power } = all;
  await expect.poll(all.now).toEqual(["online", true, "Alex"]);
  for (const call of ["list", "state", "stop"]) docker.fail(call, "late");
  await power("stop");
  await expect.poll(all.now).toEqual(["stopping", true, "Alex"]);
  const { now, sent } = await startedAgain(all);
  await nextPolls();
  expect(now()).toEqual(["stopping", false]);
  // For a tab that was back before.
  expect(sent.mock.lastCall).toMatchObject([{ type: "server", server: { state: "stopping", onlineKnown: false, online: [] } }]);
  docker.end("survival");
  for (const call of ["list", "state", "stop"]) docker.fail(call, null);
  await expect.poll(now).toEqual(["offline", true]);
});

test("a stop before the server said who plays shows nobody from before", async () => {
  const all = await playing();
  const { game, docker, ids } = all;
  await expect.poll(all.now).toEqual(["online", true, "Alex"]);
  const { next, now } = await startedAgain(all, () => void (game.says = new Promise(() => {})));
  docker.fail("stop", "late");
  await nextPolls();
  expect(now()).toEqual(["starting", false]);
  next.control.power("survival", "stop", () => ({ id: ids.adam, name: "adam" }) as never);
  await nextPolls();
  expect(now()).toEqual(["stopping", false]);
});

test("a server that knows minecraft: only at the start of a command gets its rules in every dimension", async () => {
  const worlds = new Map(["overworld", "the_nether", "the_end"].map((world) => [world, "true"]));
  const { now } = await playing(list(), {
    plugins: true,
    rule(command) {
      const found = /^minecraft:(?:execute in minecraft:(\w+) run )?gamerule keepInventory(?: (\w+))?$/.exec(command);
      if (!found) return `Incorrect argument for command${command}<--[HERE]`;
      const [, world = "overworld", value] = found;
      if (value) worlds.set(world, value);
      return `Gamerule keepInventory is ${value ? "now" : "currently"} set to: ${worlds.get(world)}`;
    },
  });
  await expect.poll(now).toEqual(["online", true]);
  expect([...worlds]).toEqual([["overworld", "false"], ["the_nether", "false"], ["the_end", "false"]]);
});

test("a server with plugins gets minecraft: before every command of Specula, and the next start asks again", async () => {
  const { game, now, power, page } = await playing(list(), { plugins: true });
  await expect.poll(now).toEqual(["online", true]);
  await nextPolls();
  await page.call("PATCH", "/api/servers/survival/settings", { rules: { keepInventory: true } });
  await nextPolls();
  expect(game.ran.length).toBeGreaterThan(4);
  expect(game.ran.filter((command) => !command.startsWith("minecraft:"))).toEqual([]);
  // What someone types is sent as it is.
  await page.call("POST", "/api/servers/survival/command", { command: "list" });
  expect(game.ran).toContain("list");
  game.plugins = false;
  await power("stop");
  await expect.poll(now).toEqual(["offline", true]);
  // The last question can still be on its way.
  await nextPolls();
  game.ran.length = 0;
  await power("start");
  await expect.poll(now).toEqual(["online", true]);
  await nextPolls();
  expect(game.ran.filter((command) => command.startsWith("minecraft:"))).toEqual(["minecraft:list uuids"]);
  expect(game.ran.filter((command) => command === "list uuids").length).toBeGreaterThan(1);
});

test("everyone who sees the server hears who plays, without ids, and nobody else", async () => {
  const { game, now, as, fill, servers } = await playing(list());
  await fill.account("nina", { roles: { creative: "admin" } });
  const [jonas, nina] = [await (await as("jonas")).listen(), await (await as("nina")).listen()];
  await expect.poll(now).toEqual(["online", true]);
  game.says = list("Alex");
  await expect.poll(() => servers(jonas.heard()).at(-1)!.online).toEqual([{ name: "Alex", joinedAt: 1000 }]);
  expect([jonas.text().includes(id(0)), nina.text().includes("Alex")]).toEqual([false, false]);
});

const seen = (db: Db) => db.prepare("SELECT uuid, name, firstSeen, lastSeen FROM seenPlayers WHERE server = 'survival' ORDER BY firstSeen, uuid").raw().all();

test("everyone who was seen is kept with their last name and the first and last time, also once they left", async () => {
  const { game, now, at, parts } = await playing();
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  expect(seen(parts.db)).toEqual([[id(0), "Alex", 1000, 1000]]);
  at(30_000);
  await nextPolls();
  // Nothing is written within a minute.
  expect(seen(parts.db)).toEqual([[id(0), "Alex", 1000, 1000]]);
  at(61_000);
  await expect.poll(() => seen(parts.db)).toEqual([[id(0), "Alex", 1000, 61_000]]);
  at(62_000);
  game.says = list("Alexandra", "Kim");
  await expect.poll(() => seen(parts.db)).toEqual([[id(0), "Alexandra", 1000, 62_000], [id(1), "Kim", 62_000, 62_000]]);
  // With the answer itself, or one that is still on its way counts for then.
  game.says = () => (at(500_000), list());
  await expect.poll(now).toEqual(["online", true]);
  expect(seen(parts.db)).toEqual([[id(0), "Alexandra", 1000, 62_000], [id(1), "Kim", 62_000, 62_000]]);
});

test("at most 1000 new ones a day are kept for each server, and all of them show", async () => {
  const { parts } = await playing(list());
  const { db } = parts;
  const faces = new Set<string>();
  const note = (from: number, count: number, at: number, server = "survival") => notePlayers(db, server, Array.from({ length: count }, (_, i) => ({ uuid: id(from + i), name: `P${from + i}` })), at, (uuid) => faces.add(uuid));
  const count = (server = "survival") => db.prepare("SELECT count(*) FROM seenPlayers WHERE server = ?").pluck().get(server);
  parts.control.close();
  note(0, 700, 1000);
  note(5000, 700, 2000);
  expect([count(), JSON.parse(db.prepare<[], string>("SELECT online FROM servers WHERE id = 'survival'").pluck().get()!).length]).toEqual([1000, 700]);
  note(5000, 700, 3000);
  note(9000, 10, 1000 + 86_399_999);
  // Mojang is not asked about the others either.
  expect([count(), faces.size]).toEqual([1000, 1000]);
  note(5000, 10, 1000, "creative");
  expect(count("creative")).toBe(10);
  // The first 700 are a day old.
  note(9000, 10, 1000 + 86_400_000);
  // They were online before, and get their face only now.
  expect([count(), faces.has(id(9000)), faces.size]).toEqual([1010, true, 1010]);
});

test("whoever comes online needs a face from then on, who just stays or left is not asked for again", async () => {
  const { game, now, at, parts } = await playing();
  const needed = () => parts.db.prepare("SELECT uuid, neededAt FROM skins ORDER BY uuid").raw().all();
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  expect(needed()).toEqual([[id(0), 1000]]);
  at(5000);
  game.says = list("Alex", "Kim");
  await expect.poll(now).toEqual(["online", true, "Kim", "Alex"]);
  expect(needed()).toEqual([[id(0), 1000], [id(1), 5000]]);
  game.says = list();
  await expect.poll(now).toEqual(["online", true]);
  at(9000);
  game.says = list("Alex");
  await expect.poll(now).toEqual(["online", true, "Alex"]);
  expect(needed()).toEqual([[id(0), 9000], [id(1), 5000]]);
});

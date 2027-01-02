import { expect, onTestFinished, test } from "vitest";
import { filled as withGame, FOX, fox, lena, NEW, QUICK, tom } from "./testGame.ts";

const DONE = [204, ""];
const refused = (status: number, error: string) => [status, { error }];

/** Survival runs, and Mossfox and TinkerTom play on it. */
async function filled({ lists = QUICK.lists, plugins = false, start = true } = {}) {
  const all = await withGame({ lists });
  const { game, db } = all;
  game.online = [fox, tom];
  game.plugins = plugins;
  if (start) await all.start();
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    const stream = await page.listen();
    const seen = () => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === "survival" ? [event.server.online.map((one) => one.name).sort()] : []));
    const kick = (player: string, reason: unknown = "", server = "survival") => page.call("POST", `/api/servers/${server}/players/${encodeURIComponent(player)}/kick`, { reason });
    return { ...page, seen, kick };
  };
  return { ...all, as, log: () => db.prepare("SELECT kind, name, details FROM activity WHERE kind = 'kicked' ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")) };
}

test("whoever plays is thrown out, the pages hear it at once, and it is in the log without an address", async () => {
  const { as, game, log } = await filled();
  const [mira, jonas] = [await as("mira"), await as("jonas")];
  expect(mira.seen().at(-1)).toEqual(["Mossfox", "TinkerTom"]);
  const before = mira.seen().length;
  expect(await mira.kick("mossFOX", " griefed\n@a see https://x.org/secret ")).toEqual(DONE);
  expect(game.ran.filter((one) => one.startsWith("kick"))).toEqual(["kick Mossfox griefed @\u200ca see https://x.org/secret"]);
  expect([mira.seen().slice(before), jonas.seen().at(-1)]).toEqual([[["TinkerTom"]], ["TinkerTom"]]);
  expect(log()).toEqual(['kicked mira {"player":"Mossfox","reason":"griefed @a see \u2026"}']);
  expect(await mira.kick("TinkerTom", "x".repeat(300))).toEqual(DONE);
  expect([game.ran.at(-1), mira.seen().at(-1)]).toEqual([`kick TinkerTom ${"x".repeat(200)}`, []]);
});

test("who plays is asked right before: who just came is found, who just left is not", async () => {
  const { as, game, log } = await filled();
  const mira = await as("mira");
  game.online = [tom, { uuid: NEW, name: ".Steve" }];
  expect([await mira.kick("Mossfox"), mira.seen().at(-1)]).toEqual([refused(409, "offline"), [".Steve", "TinkerTom"]]);
  expect(await mira.kick(".steve")).toEqual(DONE);
  expect([game.ran.filter((one) => one.startsWith("kick")), log().length]).toEqual([["kick .Steve"], 1]);
});

test("with plugins the game's own command is used, and an old game that says it in other words counts too", async () => {
  const { as, game, log } = await filled({ plugins: true });
  const mira = await as("mira");
  expect([await mira.kick("Mossfox", "a"), game.ran.at(-1)]).toEqual([DONE, "minecraft:kick Mossfox a"]);
  // Nobody can be read from it: who was there last counts, and then only what the game says.
  game.says = "Somebody is here";
  expect([await mira.kick("lena_baut"), await mira.kick("TinkerTom"), log().length]).toEqual([refused(409, "offline"), DONE, 2]);
  game.online = [tom];
  game.deaf = true;
  expect([await mira.kick("TinkerTom"), log().length]).toEqual([refused(503, "noAnswer"), 2]);
});

test("no right, no name, no reason: nothing is sent", async () => {
  const { as, game, db, log, fill } = await filled();
  await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  const [mira, nora, jonas] = [await as("mira"), await as("nora"), await as("jonas")];
  expect([await jonas.kick("Mossfox"), await nora.kick("Mossfox", "", "creative")]).toEqual(Array(2).fill(refused(403, "forbidden")));
  expect([await mira.kick("Mossfox", "", "creative"), await mira.kick("Mossfox", "", "old")]).toEqual(Array(2).fill(refused(404, "unknown")));
  for (const name of ["@a", "a\nstop", "x; stop", "Mossfox x", "../ops", "a".repeat(17), FOX]) expect([name, await mira.kick(name)]).toEqual([name, refused(400, "invalid")]);
  for (const body of [{}, { reason: null }, { reason: 1 }, { reason: "", by: "olivia" }]) expect(await mira.call("POST", "/api/servers/survival/players/Mossfox/kick", body)).toEqual(refused(400, "invalid"));
  // Taken away while the game says who plays.
  let asked = false;
  const { says } = game;
  Object.defineProperty(game, "says", { configurable: true, get: () => ((asked = true), db.exec("UPDATE roles SET role = 'helper' WHERE server = 'survival'"), says) });
  expect([await mira.kick("Mossfox"), asked]).toEqual([refused(403, "forbidden"), true]);
  expect([game.ran.filter((one) => one.startsWith("kick")), log()]).toEqual([[], []]);
});

test("a server that is not up, or without a line", async () => {
  const { as, game, db, rcon, start, log } = await filled({ start: false });
  const mira = await as("mira");
  expect(await mira.kick("Mossfox")).toEqual(refused(409, "offline"));
  await start();
  for (const state of ["starting", "stopping", "crashed"]) {
    db.prepare("UPDATE servers SET state = ? WHERE id = 'survival'").run(state);
    expect([state, await mira.kick("Mossfox")]).toEqual([state, state === "crashed" ? refused(409, "offline") : refused(503, "busy")]);
  }
  db.exec("UPDATE servers SET state = 'online' WHERE id = 'survival'");
  await rcon.close();
  await expect.poll(() => mira.kick("Mossfox")).toEqual(refused(503, "noLine"));
  expect([game.ran.filter((one) => one.startsWith("kick")), log()]).toEqual([[], []]);
});

test("the game does not do it, does not answer, or the player was faster", async () => {
  const { as, game, log } = await filled();
  const mira = await as("mira");
  game.deaf = true;
  expect([await mira.kick("Mossfox"), mira.seen().at(-1)]).toEqual([refused(503, "notTaken"), ["Mossfox", "TinkerTom"]]);
  game.deaf = false;
  game.before = () => void (game.online = [tom]);
  expect([await mira.kick("Mossfox"), mira.seen().at(-1), log()]).toEqual([refused(409, "offline"), ["TinkerTom"], []]);
  game.before = () => {};
  game.says = null;
  const ran = game.ran.length;
  expect([await mira.kick("TinkerTom"), game.ran.length]).toEqual([refused(503, "notTaken"), ran]);
});

test("without an answer nobody knows, one that comes late counts, and who is back at once was kicked", async () => {
  const { as, game, log } = await filled();
  const mira = await as("mira");
  game.after = () => new Promise((done) => setTimeout(done, QUICK.lists.most + 100));
  expect([await mira.kick("Mossfox"), log().length]).toEqual([DONE, 1]);
  game.after = () => void game.online.push(tom);
  expect([await mira.kick("TinkerTom"), log().length, mira.seen().at(-1)]).toEqual([DONE, 2, ["TinkerTom"]]);
  game.after = () => {};
  game.mute = true;
  expect([await mira.kick("TinkerTom"), log().length]).toEqual([refused(503, "noAnswer"), 2]);
});

test("two at the same moment are one kick, and another player does not wait for it", async () => {
  const { as, game, log } = await filled({ lists: { ...QUICK.lists, most: 1500 } });
  const [mira, adam] = [await as("mira"), await as("adam")];
  expect((await Promise.all([mira.kick("Mossfox"), adam.kick("MOSSFOX")])).map(([status]) => status).sort()).toEqual([204, 409]);
  expect([game.ran.filter((one) => one.startsWith("kick")).length, log().length]).toEqual([1, 1]);
  game.online = [fox, tom, lena];
  game.ran.length = 0;
  const done: string[] = [];
  game.deaf = true;
  const first = mira.kick("Mossfox").then(() => done.push("first"));
  await expect.poll(() => game.ran.at(-1)).toBe("kick Mossfox");
  game.deaf = false;
  expect([await adam.kick("TinkerTom"), done]).toEqual([DONE, []]);
  await first;
});

test("two names that differ only in their case: the game could take either, so nobody is kicked", async () => {
  const { as, game } = await filled();
  game.online = [fox, { uuid: NEW, name: "MossFox" }];
  const mira = await as("mira");
  expect([await mira.kick("Mossfox"), game.online.length]).toEqual([refused(503, "notTaken"), 2]);
});

test("it is over before the page gives up, also one that waited for its turn", async () => {
  // Ten times shorter than the real ones, so 30 seconds are 3.
  const { as, game } = await filled({ lists: { look: 100_000, broken: 6000, most: 500, often: 50, waits: 1500 } });
  const mira = await as("mira");
  game.deaf = true;
  const from = performance.now();
  const ended = await Promise.all(Array.from({ length: 6 }, () => mira.kick("Mossfox").then(([, body]) => [(body as { error: string }).error, performance.now() - from] as const)));
  expect(Math.max(...ended.map(([, at]) => at))).toBeLessThan(3000);
  expect(new Set(ended.map(([error]) => error))).toEqual(new Set(["notTaken", "busy"]));
});

test("a server removed meanwhile leaves no entry, and Specula that ends does not wait", async () => {
  const { as, game, db, log, parts } = await filled({ lists: { ...QUICK.lists, most: 1500 } });
  const mira = await as("mira");
  game.before = () => void db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
  onTestFinished(() => void (game.before = () => {}));
  expect([await mira.kick("Mossfox"), log()]).toEqual([DONE, []]);
  db.exec("UPDATE servers SET removedAt = NULL WHERE id = 'survival'");
  game.deaf = true;
  game.before = () => parts.kicks.close();
  const from = performance.now();
  expect(await mira.kick("TinkerTom")).toEqual(refused(503, "notTaken"));
  expect(performance.now() - from).toBeLessThan(1500);
});

test("the word of the game counts with a team before the name", async () => {
  const { as, game, log } = await filled();
  const mira = await as("mira");
  game.says = "Somebody is here";
  game.team = "[Mod] ";
  expect([await mira.kick("Mossfox"), log().length]).toEqual([DONE, 1]);
});

test("many kicks at once leave room for what an admin sends", async () => {
  const { as, game } = await filled({ lists: { ...QUICK.lists, most: 3000, waits: 10_000 } });
  const [mira, adam] = [await as("mira"), await as("adam")];
  game.online = Array.from({ length: 40 }, (_, i) => ({ uuid: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, name: `p${i}` }));
  game.after = () => new Promise((done) => setTimeout(done, 50));
  const kicks = game.online.map(({ name }) => mira.kick(name));
  await expect.poll(() => game.ran.length).toBeGreaterThan(0);
  expect(await adam.call("POST", "/api/servers/survival/command", { command: "say hi" })).toEqual(DONE);
  const ended = await Promise.all(kicks);
  expect(ended.filter(([status]) => status === 204).length).toBeGreaterThanOrEqual(4);
  expect(ended.filter(([status]) => status !== 204)).toEqual(Array(40 - ended.filter(([status]) => status === 204).length).fill(refused(503, "busy")));
  expect(await mira.kick(game.online[0].name)).toEqual(DONE);
});

test("Minecraft 1.12 says in its own words that nobody plays there", async () => {
  const { as, game, log } = await filled();
  const mira = await as("mira");
  game.old = true;
  game.before = () => void (game.online = []);
  expect([await mira.kick("Mossfox"), log()]).toEqual([refused(409, "offline"), []]);
});

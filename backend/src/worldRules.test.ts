import { expect, onTestFinished, test, vi } from "vitest";

import type { SavedGame, WorldRules } from "../../shared/game.ts";
import { RULE_KEYS, RULES, UNTIL_RULES, type RuleKey } from "../../shared/gameRules.ts";
import { openRcon, RconError, type Rcon } from "./rcon.ts";
import { fakeRcon } from "./testRcon.ts";
import { setWorldRules } from "./worldRules.ts";

const GAME = {
  maxPlayers: 20, whitelist: true, messageTop: "", messageBottom: "", resourcePack: "", resourcePackRequired: false, idleKick: 0, difficulty: "easy", gameMode: "survival", forceGameMode: false,
  pvp: false, monsters: false, nether: false, commandBlocks: false, spawnProtection: 0, worldBorder: 1000, viewDistance: 5, simulationDistance: 5, seed: "", hardcore: false,
} satisfies SavedGame;
const TURNED: WorldRules = { keepInventory: true, mobGriefing: false, fireSpread: false, dayNight: false, weather: false, phantoms: false, sleepPercent: 40 };
const saved = (game: object = {}, rules: object = {}) => () => ({ game: { ...GAME, ...game } as SavedGame, rules: { ...TURNED, ...rules } as WorldRules });

const WORLDS = ["overworld", "the_nether", "the_end"];
type Era = "1.12.2" | "1.13" | "1.21.8" | "1.21.10" | "1.21.11" | "26.4.1";
const ERAS: Era[] = ["1.12.2", "1.13", "1.21.8", "1.21.10", "1.21.11", "26.4.1"];
const LATE = ["phantoms", "sleepPercent"];

/** Answers in the words that the real servers of these versions gave. Each world has its own rules, as Paper does it. */
function game(era: Era, { without = [] as string[], answer = (_: string, real: () => string): string | Promise<string> => real() } = {}) {
  const at = ERAS.indexOf(era);
  const known = RULE_KEYS.filter((key) => (at >= 2 || !LATE.includes(key)) && (at >= 3 || !(UNTIL_RULES as readonly string[]).includes(key)));
  const fresh = () => new Map(known.map((key) => [at >= 4 ? RULES[key].renamed : RULES[key].rule, key === "sleepPercent" ? "100" : key === "fireSpread" && at >= 4 ? "128" : key === "keepInventory" ? "false" : "true"]));
  const worlds = Object.fromEntries(WORLDS.filter((world) => !without.includes(world)).map((world) => [world, fresh()]));
  const sent: string[] = [];
  function run(command: string): string {
    const [, world = "overworld", name, value] = /^(?:execute in minecraft:(\w+) run )?gamerule ([\w:]+)(?: (.+))?$/.exec(command)!;
    const inside = command.startsWith("execute");
    if (era === "1.12.2") {
      if (inside) return "Entity 'in' cannot be found";
      // It makes a new one.
      if (value) return (worlds[world].set(name, value), `Game rule ${name} has been updated to ${value}`);
      return worlds[world].has(name) ? `${name} = ${worlds[world].get(name)}` : `No game rule called '${name}' is available`;
    }
    if ((inside && era === "1.13") || !worlds.overworld.has(name)) return `Incorrect argument for command\n${inside ? "... " : ""}gamerule ${name}${value ? ` ${value}` : ""}<--[HERE]`;
    if (!worlds[world]) return `Unknown dimension 'minecraft:${world}'`;
    if (value) worlds[world].set(name, value);
    const [word, colon] = era === "26.4.1" ? ["Game rule", ""] : ["Gamerule", ":"];
    return `${word} ${name} is ${value ? "now" : "currently"} set to${colon} ${worlds[world].get(name)}`;
  }
  const rcon: Rcon = { state: "connected", blocked: null, close() {}, send: async (command) => (sent.push(command), answer(command, () => run(command))) };
  return { rcon, worlds, sent, sets: () => sent.filter((command) => /gamerule \S+ /.test(command)) };
}
const all = (result: string, but: Partial<Record<RuleKey, string>> = {}) => ({ ...Object.fromEntries(RULE_KEYS.map((key) => [key, result])), ...but });
const FILE = { pvp: "file", monsters: "file", nether: "file", commandBlocks: "file" };
const GONE = { phantoms: "missing", sleepPercent: "missing" };

test("every rule is set in every dimension, with the names and values of the version, and nothing is sent that is right already", async () => {
  const cases: [Era, object, object][] = [
    ["1.21.8", FILE, { keepInventory: "true", doFireTick: "false", doInsomnia: "false", playersSleepingPercentage: "40" }],
    ["1.21.10", {}, { pvp: "false", spawnMonsters: "false", allowEnteringNetherUsingPortals: "false", commandBlocksEnabled: "false", doFireTick: "false" }],
    ["1.21.11", {}, { pvp: "false", spawn_monsters: "false", allow_entering_nether_using_portals: "false", command_blocks_work: "false", keep_inventory: "true", fire_spread_radius_around_player: "0", players_sleeping_percentage: "40" }],
    ["26.4.1", {}, { pvp: "false", advance_time: "false", advance_weather: "false", spawn_phantoms: "false", mob_griefing: "false" }],
  ];
  for (const [era, but, values] of cases) {
    const { rcon, worlds, sets } = game(era);
    expect(await setWorldRules(rcon, saved()), era).toEqual(all("set", but));
    for (const world of WORLDS) expect(Object.fromEntries(worlds[world]), `${era} ${world}`).toMatchObject(values);
    const before = sets().length;
    expect(await setWorldRules(rcon, saved())).toEqual(all("set", but));
    expect(sets()).toHaveLength(before);
    worlds.the_nether.set("pvp", "true");
    await setWorldRules(rcon, saved());
    expect(worlds.the_nether.get("pvp")).toBe(but === FILE ? "true" : "false");
  }
});

test("up to 1.12.2 and on 1.13 nothing runs inside a dimension, a rule it does not have is never sent, and none comes into being", async () => {
  for (const era of ["1.12.2", "1.13"] as const) {
    const { rcon, worlds, sets } = game(era);
    const names = [...worlds.overworld.keys()];
    expect(await setWorldRules(rcon, saved()), era).toEqual(all("set", { ...FILE, ...GONE }));
    expect([...worlds.overworld.keys()]).toEqual(names);
    expect(Object.fromEntries(worlds.overworld)).toMatchObject({ keepInventory: "true", doFireTick: "false", doWeatherCycle: "false" });
    expect(sets().filter((command) => !/^gamerule (keepInventory|mobGriefing|doFireTick|doDaylightCycle|doWeatherCycle) (true|false)$/.test(command))).toEqual([]);
  }
  // One that somebody made there by a wrong name stays theirs.
  const { rcon, worlds } = game("1.12.2");
  worlds.overworld.set("pvp", "true").set("keep_inventory", "true");
  expect(await setWorldRules(rcon, saved())).toMatchObject(FILE);
  expect(worlds.overworld.get("pvp")).toBe("true");
});

test("a rule called pvp that a mod added before 1.21.9 is the mod's, and the four stay lines of the file", async () => {
  const { rcon, worlds, sent } = game("1.21.8");
  for (const world of WORLDS) worlds[world].set("pvp", "true");
  expect(await setWorldRules(rcon, saved())).toEqual(all("set", FILE));
  expect(WORLDS.map((world) => worlds[world].get("pvp"))).toEqual(["true", "true", "true"]);
  expect(sent.filter((command) => command.includes("pvp"))).toEqual([]);
});

test("only the rules that changed are asked for and set", async () => {
  const { rcon, sets, sent } = game("1.21.11");
  expect(await setWorldRules(rcon, saved(), ["fireSpread"])).toEqual({ fireSpread: "set" });
  expect(sets()).toEqual(WORLDS.map((world) => `execute in minecraft:${world} run gamerule fire_spread_radius_around_player 0`));
  expect(sent.join()).not.toContain("monsters");
  expect(await setWorldRules(game("1.21.8").rcon, saved(), ["pvp"])).toEqual({ pvp: "file" });
});

test("a command block that turns PvP and command blocks on again is off before the other rules are set, in whichever dimension it stands", async () => {
  for (const era of ["1.21.10", "1.21.11"] as const) {
    const blocks = era === "1.21.10" ? RULES.commandBlocks.rule : RULES.commandBlocks.renamed;
    for (const home of WORLDS) {
      const { rcon, worlds } = game(era, {
        answer: (_, real) => {
          // Its tick, between any two commands.
          if (worlds[home].get(blocks) === "true") for (const world of WORLDS) worlds[world].set("pvp", "true").set(blocks, "true");
          return real();
        },
      });
      expect(await setWorldRules(rcon, saved()), `${era} ${home}`).toEqual(all("set"));
      for (const world of WORLDS) expect([worlds[world].get("pvp"), worlds[world].get(blocks)], `${era} ${home} ${world}`).toEqual(["false", "false"]);
    }
  }
});

test("command blocks that turn each other on again are never said to be off while one runs", async () => {
  const blocks = RULES.commandBlocks.renamed;
  const ends = async (turnsOn: Record<string, string>) => {
    const { rcon, worlds } = game("1.21.11", {
      answer: (command, real) => {
        // Only some ticks fall between two commands.
        const running = command.endsWith("false") ? Object.keys(turnsOn).filter((home) => worlds[home].get(blocks) === "true") : [];
        for (const home of running) worlds[turnsOn[home]].set(blocks, "true");
        return real();
      },
    });
    const { commandBlocks } = await setWorldRules(rcon, saved());
    return [commandBlocks, WORLDS.some((world) => worlds[world].get(blocks) === "true")];
  };
  expect(await ends({ the_end: "the_nether", the_nether: "overworld" })).toEqual(["set", false]);
  // In a circle they win, and that is said.
  expect(await ends({ overworld: "the_nether", the_nether: "overworld" })).toEqual(["failed", true]);
  expect(await ends({ overworld: "the_nether", the_nether: "the_end", the_end: "overworld" })).toEqual(["failed", true]);
});

test("a wrong saved value is never sent, the others are still set", async () => {
  for (const wrong of ["true\nop someone", "no", 1, null, undefined]) {
    const { rcon, sent, worlds } = game("1.21.11");
    expect(await setWorldRules(rcon, saved({ pvp: wrong }, { sleepPercent: 101, keepInventory: wrong }))).toEqual(all("set", { pvp: "notValid", sleepPercent: "notValid", keepInventory: "notValid" }));
    expect(sent.filter((command) => /(pvp|percentage|keep_inventory) /.test(command))).toEqual([]);
    expect(worlds.the_end.get("spawn_monsters")).toBe("false");
  }
  // Saved before there was a switch for them: off, as the page shows it.
  const { rcon, worlds } = game("1.21.11");
  expect(await setWorldRules(rcon, saved({ commandBlocks: undefined }), ["commandBlocks"])).toEqual({ commandBlocks: "set" });
  expect(worlds.overworld.get("command_blocks_work")).toBe("false");
});

test("a server without a Nether or an End has nothing to set there, one without an Overworld is not believed", async () => {
  expect(await setWorldRules(game("1.21.11", { without: ["the_nether", "the_end"] }).rcon, saved())).toEqual(all("set"));
  const odd = game("1.21.11", { answer: (command, real) => (command.includes("overworld") ? "Unknown dimension 'minecraft:overworld'" : real()) });
  expect(await setWorldRules(odd.rcon, saved())).toEqual(all("failed"));
  expect(odd.sets()).toEqual([]);
});

test("Paper up to 1.15.2 only says that something went wrong when its Nether is off, and that counts nowhere else", async () => {
  const wrong = "An unexpected error occurred trying to execute that command";
  const broken = (era: Era, world: string) => game(era, { answer: (command, real) => (command.includes(world) ? wrong : real()) });
  const { rcon, worlds } = broken("1.21.8", "the_nether");
  expect(await setWorldRules(rcon, saved())).toEqual(all("set", FILE));
  expect([worlds.overworld, worlds.the_end].map((rules) => rules.get("keepInventory"))).toEqual(["true", "true"]);
  expect(await setWorldRules(broken("1.21.8", "the_nether").rcon, saved({ nether: true }))).toEqual(all("failed", FILE));
  expect(await setWorldRules(broken("1.21.8", "the_end").rcon, saved())).toEqual(all("failed", FILE));
  expect(await setWorldRules(broken("1.21.8", "overworld").rcon, saved())).toEqual(all("failed"));
  for (const era of ["1.21.10", "1.21.11"] as const) expect(await setWorldRules(broken(era, "the_nether").rcon, saved()), era).toEqual(all("failed"));
  // Nor does it say that the server knows a rule.
  expect(await setWorldRules(broken("1.21.8", "gamerule allowEntering").rcon, saved())).toEqual(all("failed"));
});

test("an answer that is not exactly Minecraft's sentence for this rule says nothing, and nothing is set then", async () => {
  const lies = [
    "", "§aGamerule pvp is currently set to: false", "Gamerule pvp is currently set to: false\nGamerule pvp is currently set to: true", "Gamerule keep_inventory is currently set to: false", "Gamerule pvp is currently set to: off",
    "Gamerule pvp is currently set to: 99999999999", "xGamerule pvp is currently set to: false", "false", "No game rule called 'keep' is available", "Incorrect argument for command\ngamerule pv<--[HERE]", "constructor",
  ];
  for (const lie of lies) {
    const { rcon, sets } = game("1.21.11", { answer: (command, real) => (command.includes("the_nether run gamerule pvp") ? lie : real()) });
    expect(await setWorldRules(rcon, saved()), lie).toEqual(all("set", { pvp: "failed" }));
    expect(sets().filter((command) => command.includes("the_nether run gamerule pvp"))).toEqual([]);
    const first = game("1.21.11", { answer: () => lie });
    expect(await setWorldRules(first.rcon, saved()), lie).toEqual(all("failed"));
    expect(first.sets()).toEqual([]);
  }
});

test("a rule that one dimension knows and another does not, or that something puts back, failed", async () => {
  const half = game("1.21.11", { answer: (command, real) => (command.endsWith("the_end run gamerule pvp") ? "Incorrect argument for command... gamerule pvp<--[HERE]" : real()) });
  expect(await setWorldRules(half.rcon, saved(), ["pvp"])).toEqual({ pvp: "failed" });
  // It says yes and does nothing, as when a plugin forbids it.
  const deaf = game("1.21.11", { answer: (command, real) => (/pvp false$/.test(command) ? "Gamerule pvp is now set to: false" : real()) });
  expect(await setWorldRules(deaf.rcon, saved())).toEqual(all("set", { pvp: "failed" }));
  expect(deaf.sets().filter((command) => command.includes("pvp")).length).toBe(6);
});

test("a command that may have run is not sent again before the server was asked", async () => {
  for (const ran of [true, false]) {
    let once = true;
    const { rcon, sent, worlds } = game("1.21.11", {
      answer: (command, real) => {
        if (!once || !command.endsWith("pvp false")) return real();
        once = false;
        if (ran) real();
        throw new RconError("late", true);
      },
    });
    expect(await setWorldRules(rcon, saved(), ["pvp"])).toEqual({ pvp: "set" });
    const [ask, set] = ["execute in minecraft:overworld run gamerule pvp", "execute in minecraft:overworld run gamerule pvp false"];
    expect(sent.filter((command) => command.includes("overworld run gamerule pvp"))).toEqual(ran ? [ask, set, ask] : [ask, set, ask, set, ask]);
    expect(worlds.overworld.get("pvp")).toBe("false");
  }
});

test("someone who saves in between wins, also over an older call that still runs", async () => {
  let pvp = false;
  const now = () => saved({ pvp })();
  const { rcon, worlds } = game("1.21.11", {
    async answer(command, real) {
      if (!pvp && command.endsWith("the_nether run gamerule pvp")) {
        expect(worlds.overworld.get("pvp")).toBe("false");
        pvp = true;
        expect(await setWorldRules(rcon, now, ["pvp"])).toEqual({ pvp: "set" });
      }
      return real();
    },
  });
  expect(await setWorldRules(rcon, now, ["pvp"])).toEqual({ pvp: "set" });
  expect(WORLDS.map((world) => worlds[world].get("pvp"))).toEqual(["true", "true", "true"]);
});

test("over the real line: it works, and when the server goes away in the middle the rest failed and nothing throws", async () => {
  const { rcon: inside, worlds } = game("1.21.11");
  const server = await fakeRcon({ answer: (command) => inside.send(command) });
  onTestFinished(() => server.close());
  const rcon = openRcon(server);
  onTestFinished(() => rcon.close());
  await vi.waitFor(() => expect(rcon.state).toBe("connected"));
  expect(await setWorldRules(rcon, saved())).toEqual(all("set"));
  expect(worlds.the_nether.get("pvp")).toBe("false");

  const again = setWorldRules(rcon, saved({ pvp: true, monsters: true }, { keepInventory: false }));
  await vi.waitFor(() => expect(server.ran.some((command) => command.endsWith("spawn_monsters true"))).toBe(true), { interval: 0 });
  server.cut();
  const results = await again;
  expect(results.pvp).toBe("set");
  expect(results.keepInventory).toBe("failed");
  rcon.close();
  expect(await setWorldRules(rcon, saved())).toEqual(all("failed"));
});

test("an error that is not the line's is not swallowed", async () => {
  const { rcon } = game("1.21.11", { answer: () => { throw new TypeError("a bug"); } });
  await expect(setWorldRules(rcon, saved())).rejects.toThrow("a bug");
});

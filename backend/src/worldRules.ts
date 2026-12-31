import { isGameValue, readGame, type SavedGame, type WorldRules } from "../../shared/game.ts";
import { RULE_KEYS, ruleName, RULES, ruleValue, UNTIL_RULES, type RuleKey, type RuleRange } from "../../shared/gameRules.ts";
import { RconError, type Rcon } from "./rcon.ts";

/**
 * set: the server says so, in Overworld, Nether and End. Others, from a datapack or a plugin, are not asked: on Paper they keep their own.
 * file: this version reads it from server.properties when it starts. missing: it has no such rule. notValid: isGameValue refuses what is saved, so it was not sent. failed: the server did not take it, or nobody knows.
 */
export type RuleResult = "set" | "file" | "missing" | "notValid" | "failed";
type Saved = { game: SavedGame; rules: WorldRules };
/** What `gamerule` says about one rule. old: in the words of 1.12.2 and before. error: it tried and something went wrong. Null: anything else, or the line broke. */
type Heard = { value: string; old: boolean } | "missing" | "noDimension" | "error" | null;

const wasLine = (key: RuleKey): key is (typeof UNTIL_RULES)[number] => (UNTIL_RULES as readonly RuleKey[]).includes(key);
/** Paper and those like it keep rules for each dimension. */
const DIMENSIONS = ["overworld", "the_nether", "the_end"].map((name) => `execute in minecraft:${name} run `);
const NETHER = DIMENSIONS[1];

/** The answer is text from strangers, so only the exact sentence counts: "Gamerule pvp is currently set to: true", from 26.x on "Game rule pvp is currently set to true", up to 1.12.2 "pvp = true". */
function read(answer: string, name: string): Heard {
  const text = answer.trim();
  const said = /^(?:Game ?rule (?<now>\w+) is currently set to:?|(?<old>\w+) =) (?<value>true|false|-?\d{1,10})$/.exec(text)?.groups;
  if (said && (said.now ?? said.old) === name) return { value: said.value, old: said.old !== undefined };
  if (text === `No game rule called '${name}' is available`) return "missing";
  if (text.startsWith("Incorrect argument for command") && text.endsWith(`gamerule ${name}<--[HERE]`)) return "missing";
  if (text === "An unexpected error occurred trying to execute that command") return "error";
  return /^Unknown dimension 'minecraft:the_(nether|end)'$/.test(text) ? "noDimension" : null;
}

/** Null: the line broke. Then only the next question tells whether it ran. */
const send = (rcon: Rcon, command: string) =>
  rcon.send(command).catch((error: unknown) => {
    if (error instanceof RconError) return null;
    throw error;
  });

async function ask(rcon: Rcon, name: string, where = ""): Promise<Heard> {
  const answer = await send(rcon, `${where}gamerule ${name}`);
  return answer === null ? null : read(answer, name);
}

/** Which names the server knows, and where it keeps its rules. It says so itself, since an own jar can be another version than the typed one. */
async function look(rcon: Rcon): Promise<{ range: RuleRange; places: string[] } | null> {
  let { rule: known } = RULES.keepInventory;
  let heard = await ask(rcon, known);
  let range: RuleRange = "lines";
  if (heard === "missing") {
    range = "renamed";
    known = RULES.keepInventory.renamed;
    heard = await ask(rcon, known);
  }
  if (heard === null || typeof heard === "string") return null;
  // Up to 1.12.2 a wrong name made a new rule, so one called pvp would say nothing there.
  if (heard.old) return { range: "lines", places: [""] };
  if (range === "lines") {
    // Not pvp: a mod for an older version may have added a rule with so short a name.
    const nether = await ask(rcon, RULES.nether.rule);
    if (nether !== "missing") {
      if (nether === null || typeof nether === "string") return null;
      range = "rules";
    }
  }
  // 1.13 has no `execute in` yet.
  const inside = await ask(rcon, known, DIMENSIONS[0]);
  if (inside === "missing") return { range, places: [""] };
  return inside === null || typeof inside === "string" ? null : { range, places: DIMENSIONS };
}

/** One rule in one place. It sets only a rule that is there and has another value, and only the next question says whether that worked. changed: it was not right at first and is now. */
async function settle(rcon: Rcon, name: string, where: string, wanted: () => string | null): Promise<RuleResult | "changed" | "noDimension" | "error"> {
  for (let left = 2, was: "set" | "changed" = "set"; ; left--) {
    const heard = await ask(rcon, name, where);
    if (heard === null) return "failed";
    if (typeof heard === "string") return heard;
    // Read again after every answer: someone may have saved meanwhile.
    const value = wanted();
    if (value === null) return "notValid";
    if (heard.value === value) return was;
    if (!left) return "failed";
    was = "changed";
    await send(rcon, `${where}gamerule ${name} ${value}`);
  }
}

/**
 * Sets the world rules as they are saved and tells for each one what came of it. All of them after a start, as an update, an old world or someone in the game can have changed them, else only `keys`.
 * `saved` is asked again before each command, so of two calls at once the newest save wins. Only for a server with an open line; when that breaks, the rest is "failed": call it again once it is back.
 * commandBlocks failed: one may still run and turn the others back, even those that are "set".
 * Nothing calls it yet: what starts the servers will, each time RCON connects, and the save of a running server with the keys that changed.
 * From 1.21.9 on everyone can fight and command blocks run until this is done. So a starting server needs a try to connect every second, not the growing pause of openRcon.
 */
export async function setWorldRules(rcon: Rcon, saved: () => Saved, keys: readonly RuleKey[] = RULE_KEYS): Promise<Partial<Record<RuleKey, RuleResult>>> {
  const results: Partial<Record<RuleKey, RuleResult>> = {};
  const server = await look(rcon);
  // A command block could turn the others on again.
  const order = keys.includes("commandBlocks") ? (["commandBlocks", ...keys.filter((key) => key !== "commandBlocks")] as const) : keys;
  for (const key of order) {
    if (!server) {
      results[key] = "failed";
      continue;
    }
    const { range, places } = server;
    const name = ruleName(key, range);
    if (!name) {
      results[key] = "file";
      continue;
    }
    const wanted = () => {
      const { game, rules } = saved();
      const value = wasLine(key) ? readGame(game)[key] : rules[key];
      return isGameValue(wasLine(key) ? "game" : "rules", key, value) ? ruleValue(key, value, range) : null;
    };
    const heard = new Set<RuleResult | "changed">();
    // One in another dimension could turn command blocks on again too. Only a round that finds them right everywhere proves that none did.
    let rounds = key === "commandBlocks" ? 4 : 1;
    do {
      heard.clear();
      for (const where of places) {
        const result = await settle(rcon, name, where, wanted);
        // Without a Nether or an End there is nothing to set there. Up to 1.15.2 Paper has no better word for a Nether that is off.
        const isOff = result === "noDimension" || (result === "error" && where === NETHER && range === "lines" && readGame(saved().game).nether === false);
        if (!isOff) heard.add(result === "error" ? "failed" : result === "changed" && key !== "commandBlocks" ? "set" : result);
      }
    } while (--rounds && heard.has("changed"));
    const [result] = heard;
    results[key] = heard.size === 1 && result !== "changed" ? result : "failed";
  }
  return results;
}

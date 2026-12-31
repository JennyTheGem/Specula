import type { GameSettings, WorldRules } from "./game.ts";
import { compareVersions } from "./minecraftVersions.ts";

/** Lines of server.properties until Minecraft made world rules of them. */
export const UNTIL_RULES = ["pvp", "monsters", "nether", "commandBlocks"] as const;
export type RuleKey = (typeof UNTIL_RULES)[number] | keyof WorldRules;
/** lines: up to 1.21.8. rules: 1.21.9 and 1.21.10. renamed: from 1.21.11 on. */
export type RuleRange = "lines" | "rules" | "renamed";

/** The name of each setting: as a line of server.properties if it ever was one, as a world rule, and as a rule from 1.21.11 on. */
export const RULES: Record<RuleKey, { line?: string; rule: string; renamed: string }> = {
  pvp: { line: "pvp", rule: "pvp", renamed: "pvp" },
  monsters: { line: "spawn-monsters", rule: "spawnMonsters", renamed: "spawn_monsters" },
  nether: { line: "allow-nether", rule: "allowEnteringNetherUsingPortals", renamed: "allow_entering_nether_using_portals" },
  commandBlocks: { line: "enable-command-block", rule: "commandBlocksEnabled", renamed: "command_blocks_work" },
  keepInventory: { rule: "keepInventory", renamed: "keep_inventory" },
  mobGriefing: { rule: "mobGriefing", renamed: "mob_griefing" },
  fireSpread: { rule: "doFireTick", renamed: "fire_spread_radius_around_player" },
  dayNight: { rule: "doDaylightCycle", renamed: "advance_time" },
  weather: { rule: "doWeatherCycle", renamed: "advance_weather" },
  phantoms: { rule: "doInsomnia", renamed: "spawn_phantoms" },
  sleepPercent: { rule: "playersSleepingPercentage", renamed: "players_sleeping_percentage" },
};
export const RULE_KEYS = Object.keys(RULES) as RuleKey[];

/** The first version with this rule. The others are in every version, the four of UNTIL_RULES first as a line and then as a rule. */
export const RULE_FROM = { weather: "1.11", phantoms: "1.15", sleepPercent: "1.17" } as const;
const isLate = (key: RuleKey): key is keyof typeof RULE_FROM => Object.hasOwn(RULE_FROM, key);
export const hasRule = (key: RuleKey, version: string) => !isLate(key) || compareVersions(version, RULE_FROM[key]) >= 0;

/** For plain numbers only. An own jar can be another version than the typed one: there only the server itself knows. */
export const ruleRange = (version: string): RuleRange => (compareVersions(version, "1.21.11") >= 0 ? "renamed" : compareVersions(version, "1.21.9") >= 0 ? "rules" : "lines");

/** The name in `gamerule`, or null where it is a line of the file. */
export const ruleName = (key: RuleKey, range: RuleRange) => (range === "renamed" ? RULES[key].renamed : range === "lines" && RULES[key].line ? null : RULES[key].rule);

/** What stands behind that name. The value has to have passed isGameValue. */
export const ruleValue = (key: RuleKey, value: (GameSettings & WorldRules)[RuleKey], range: RuleRange) =>
  key === "fireSpread" && range === "renamed" ? (value ? "128" : "0") : String(value);

/**
 * When a change counts. runs: the version that runs, next: the one of the next start. Nothing runs: both are next.
 * restart: the running server reads it from its file, or has no such rule yet. missing: the next version does not have it either.
 */
export function ruleTime(key: RuleKey, runs: string, next: string): "now" | "restart" | "missing" {
  if (!hasRule(key, next)) return "missing";
  return hasRule(key, runs) && ruleName(key, ruleRange(runs)) ? "now" : "restart";
}

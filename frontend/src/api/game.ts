import { isServerIcon } from "../../../shared/serverIcon.ts";

/** What Minecraft reads when it starts, so a change applies after the next restart. */
export type GameSettings = {
  maxPlayers: number;
  whitelist: boolean;
  /** The two lines in Minecraft's server list. */
  messageTop: string;
  messageBottom: string;
  /** The picture beside them, as `isServerIcon` wants it. Null for none. */
  icon: string | null;
  /** An https address, or empty for none. */
  resourcePack: string;
  resourcePackRequired: boolean;
  /** In minutes, 0 is never. */
  idleKick: number;
  difficulty: "peaceful" | "easy" | "normal" | "hard";
  gameMode: "survival" | "creative" | "adventure" | "spectator";
  /** Everyone gets gameMode again on each join. */
  forceGameMode: boolean;
  pvp: boolean;
  monsters: boolean;
  nether: boolean;
  /** Blocks around spawn, 0 is off. */
  spawnProtection: number;
  /** Blocks from the centre in each direction. */
  worldBorder: number;
  /** In chunks, both. */
  viewDistance: number;
  simulationDistance: number;
  /** These two are fixed with the world. A string, since a seed does not fit into a number. */
  readonly seed: string;
  readonly hardcore: boolean;
};

/** Work at once. */
export type WorldRules = {
  keepInventory: boolean;
  mobGriefing: boolean;
  fireSpread: boolean;
  dayNight: boolean;
  weather: boolean;
  phantoms: boolean;
  /** Of the players online. At 0 one is enough. */
  sleepPercent: number;
};

export type Game = { game: GameSettings; rules: WorldRules };

/** A server saved before there was an icon has none. */
export const readGame = <Saved extends object>(saved: Saved & { icon?: string | null }) => ({ ...saved, icon: saved.icon ?? null });

export const LIMITS = {
  maxPlayers: { min: 1, max: 1000 },
  idleKick: { min: 0, max: 1440 },
  spawnProtection: { min: 0, max: 1000 },
  worldBorder: { min: 16, max: 29_999_984 },
  viewDistance: { min: 3, max: 32 },
  simulationDistance: { min: 3, max: 32 },
  sleepPercent: { min: 0, max: 100 },
};
export const DIFFICULTIES = ["peaceful", "easy", "normal", "hard"] as const;
export const GAME_MODES = ["survival", "creative", "adventure", "spectator"] as const;
export const MESSAGE_LENGTH = 59;
export const PACK_LENGTH = 500;

type Check = (value: unknown) => boolean;
const within = ({ min, max }: { min: number; max: number }): Check => (value) => Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
const oneOf = (list: readonly string[]): Check => (value) => list.includes(value as string);
const isOn: Check = (value) => typeof value === "boolean";
// A line break would start a new setting in Minecraft's file.
const isLine: Check = (value) => typeof value === "string" && value.length <= MESSAGE_LENGTH && !/[\p{Cc}\u2028\u2029]/u.test(value);
const isPack: Check = (value) => value === "" || (typeof value === "string" && value.length <= PACK_LENGTH && /^https:\/\/[^\s\p{Cc}]+$/iu.test(value) && URL.canParse(value));

/** Every field that can be saved. */
const CHECKS: { game: Record<Exclude<keyof GameSettings, "seed" | "hardcore">, Check>; rules: Record<keyof WorldRules, Check> } = {
  game: {
    maxPlayers: within(LIMITS.maxPlayers),
    whitelist: isOn,
    messageTop: isLine,
    messageBottom: isLine,
    icon: (value) => value === null || isServerIcon(value),
    resourcePack: isPack,
    resourcePackRequired: isOn,
    idleKick: within(LIMITS.idleKick),
    difficulty: oneOf(DIFFICULTIES),
    gameMode: oneOf(GAME_MODES),
    forceGameMode: isOn,
    pvp: isOn,
    monsters: isOn,
    nether: isOn,
    spawnProtection: within(LIMITS.spawnProtection),
    worldBorder: within(LIMITS.worldBorder),
    viewDistance: within(LIMITS.viewDistance),
    simulationDistance: within(LIMITS.simulationDistance),
  },
  rules: {
    keepInventory: isOn,
    mobGriefing: isOn,
    fireSpread: isOn,
    dayNight: isOn,
    weather: isOn,
    phantoms: isOn,
    sleepPercent: within(LIMITS.sleepPercent),
  },
};

/** The form and the backend ask this for every changed field. */
export function isGameValue(section: keyof Game, key: string, value: unknown) {
  const checks: Record<string, Check> = CHECKS[section];
  return Object.hasOwn(checks, key) && checks[key](value);
}

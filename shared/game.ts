import { compareVersions } from "./minecraftVersions.ts";
import { isServerIcon } from "./serverIcon.ts";

/** What Minecraft reads when it starts, so a change applies after the next restart. Newer versions have some of them as world rules: gameRules.ts. */
export type GameSettings = {
  maxPlayers: number;
  whitelist: boolean;
  /** The two lines in Minecraft's server list. */
  messageTop: string;
  messageBottom: string;
  /** The picture beside them, as `isServerIcon` wants it. Null for none. */
  icon: string | null;
  /** The names of those who play, in Minecraft's server list. Off, only their number is there. */
  showPlayers: boolean;
  /** An https address, or empty for none. */
  resourcePack: string;
  resourcePackRequired: boolean;
  /** In minutes, 0 is never. */
  idleKick: number;
  /** The IP address of everyone who joins, in the server's log. */
  logAddresses: boolean;
  difficulty: "peaceful" | "easy" | "normal" | "hard";
  gameMode: "survival" | "creative" | "adventure" | "spectator";
  /** Everyone gets gameMode again on each join. */
  forceGameMode: boolean;
  pvp: boolean;
  monsters: boolean;
  nether: boolean;
  commandBlocks: boolean;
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

/** What counts until someone saves something. The seed is empty until there is a world. */
export const DEFAULT_GAME: GameSettings = {
  maxPlayers: 20,
  whitelist: true,
  messageTop: "A Minecraft Server",
  messageBottom: "",
  showPlayers: false,
  resourcePack: "",
  resourcePackRequired: false,
  idleKick: 0,
  logAddresses: false,
  difficulty: "easy",
  gameMode: "survival",
  forceGameMode: false,
  pvp: true,
  monsters: true,
  nether: true,
  commandBlocks: false,
  spawnProtection: 16,
  worldBorder: 29_999_984,
  viewDistance: 10,
  simulationDistance: 10,
  seed: "",
  hardcore: false,
  // Last: the slowest to check, and settings.ts checks what it has after each field.
  icon: null,
};
export const DEFAULT_RULES: WorldRules = { keepInventory: false, mobGriefing: true, fireSpread: true, dayNight: true, weather: true, phantoms: true, sleepPercent: 100 };

/** What came later. A server saved before that does not have it. */
type Added = Pick<GameSettings, "icon" | "showPlayers" | "logAddresses" | "commandBlocks">;
export type SavedGame = Omit<GameSettings, keyof Added> & Partial<Added>;
export const readGame = <Saved extends object>(saved: Saved & Partial<Added>) => ({
  ...saved,
  icon: saved.icon ?? null,
  showPlayers: saved.showPlayers ?? false,
  logAddresses: saved.logAddresses ?? false,
  commandBlocks: saved.commandBlocks ?? false,
});

/** The first version where it can be off. Older ones always show the names, and always write the addresses. */
export const OFF_FROM = { showPlayers: "1.18", logAddresses: "1.20.2" };
export const canBeOff = (key: keyof typeof OFF_FROM, version: string) => compareVersions(version, OFF_FROM[key]) >= 0;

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
const SEED_LENGTH = 200;

type Check = (value: unknown) => boolean;
const within = ({ min, max }: { min: number; max: number }): Check => (value) => Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
const oneOf = (list: readonly string[]): Check => (value) => list.includes(value as string);
const isOn: Check = (value) => typeof value === "boolean";
// A line break would start a new setting in Minecraft's file.
const isLine: Check = (value) => isText(value, MESSAGE_LENGTH);
const isText = (value: unknown, longest: number) => typeof value === "string" && value.length <= longest && !/[\p{Cc}\u2028\u2029]/u.test(value);
const isPack: Check = (value) => value === "" || (typeof value === "string" && value.length <= PACK_LENGTH && /^https:\/\/[^\s\p{Cc}]+$/iu.test(value) && URL.canParse(value));

/** Every field that can be saved. */
const CHECKS: { game: Record<Exclude<keyof GameSettings, "seed" | "hardcore">, Check>; rules: Record<keyof WorldRules, Check> } = {
  game: {
    maxPlayers: within(LIMITS.maxPlayers),
    whitelist: isOn,
    messageTop: isLine,
    messageBottom: isLine,
    icon: (value) => value === null || isServerIcon(value),
    showPlayers: isOn,
    resourcePack: isPack,
    resourcePackRequired: isOn,
    idleKick: within(LIMITS.idleKick),
    logAddresses: isOn,
    difficulty: oneOf(DIFFICULTIES),
    gameMode: oneOf(GAME_MODES),
    forceGameMode: isOn,
    pvp: isOn,
    monsters: isOn,
    nether: isOn,
    commandBlocks: isOn,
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

/** The two that are fixed with the world. Nobody saves them, so isGameValue refuses them. */
export const isFixed = (key: string) => key === "seed" || key === "hardcore";
export const isFixedValue = (key: string, value: unknown) => (key === "seed" ? isText(value, SEED_LENGTH) : key === "hardcore" && isOn(value));

/** The form and the backend ask this for every changed field. */
export function isGameValue(section: keyof Game, key: string, value: unknown) {
  const checks: Record<string, Check> = CHECKS[section];
  return Object.hasOwn(checks, key) && checks[key](value);
}

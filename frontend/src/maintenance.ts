import { plain, type Announce } from "./countdown";
import de from "./i18n/de.json";
import en from "./i18n/en.json";
import { isPlayerName, MAX_REASON, samePlayer } from "./playerName";

/** Who can join during maintenance, and what everyone else reads. An empty message means the standard one. */
export type MaintenancePlan = { players: string[]; message: string };
/** Operators come from the game, they can always join. The language is the one the game's chat uses. */
export type Maintenance = MaintenancePlan & { operators: string[]; language: Announce["language"] };

export const MAX_PLAYERS = 50;

export const standardMessage = (language: Announce["language"]) => ({ en, de })[language].maintenance.game;

const has = (names: string[], name: string) => names.some((other) => samePlayer(other, name));
export const mayJoin = ({ players, operators }: Pick<Maintenance, "players" | "operators">, name: string) => has(operators, name) || has(players, name);

/** As it is stored. Throws on what no form sends. */
export function checkPlan({ players, message }: MaintenancePlan): MaintenancePlan {
  if (!Array.isArray(players) || players.length > MAX_PLAYERS || !players.every((name) => typeof name === "string" && isPlayerName(name))) throw new Error("Not a list of player names");
  if (typeof message !== "string") throw new Error("The message is text");
  return { players: players.filter((name, i) => players.findIndex((other) => samePlayer(other, name)) === i), message: plain(message, MAX_REASON) };
}

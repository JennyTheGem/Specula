// Who can join during maintenance, the same for the pages and the backend.
import type { Language } from "./pageTexts.ts";
import { isPlayerName, MAX_REASON, samePlayer } from "./playerName.ts";
import type { AlwaysJoin } from "./server.ts";
import { ownLine } from "./text.ts";

/** Who can join during maintenance, and what kicked players read. An empty message means the standard one. */
export type MaintenancePlan = { players: string[]; message: string };
/** operators and admins are all there are, also while they do not get in. The language is the one the game's chat uses. */
export type Maintenance = MaintenancePlan & { always: AlwaysJoin; operators: string[]; admins: string[]; language: Language };

export const MAX_PLAYERS = 50;

const STANDARD: Record<Language, string> = {
  en: "This server is under maintenance. Try again later.",
  de: "Dieser Server wird gerade gewartet. Versuch es später noch einmal.",
};
export const standardMessage = (language: Language) => STANDARD[language];

const has = (names: string[], name: string) => names.some((other) => samePlayer(other, name));
export type JoinRules = Pick<Maintenance, "players" | "always" | "operators" | "admins">;
/** The one rule for who can join during maintenance. A ban always wins. */
export const mayJoin = ({ players, always, operators, admins }: JoinRules, banned: { player: string }[], name: string) =>
  !banned.some((ban) => samePlayer(ban.player, name)) && (has(players, name) || (always.operators && has(operators, name)) || (always.admins && has(admins, name)));

/** Each name once, whatever its letter case. */
export const once = (names: string[]) => names.filter((name, i) => names.findIndex((other) => samePlayer(other, name)) === i);
/** Everyone who can join. */
export const guests = (rules: JoinRules, banned: { player: string }[]) => once([...rules.operators, ...rules.admins, ...rules.players]).filter((name) => mayJoin(rules, banned, name));

/** As it is stored. Throws on what no form sends. */
export function checkPlan({ players, message }: MaintenancePlan): MaintenancePlan {
  if (!Array.isArray(players) || players.length > MAX_PLAYERS || !players.every((name) => typeof name === "string" && isPlayerName(name))) throw new Error("Not a list of player names");
  if (typeof message !== "string") throw new Error("The message is text");
  return { players: once(players), message: ownLine(message, MAX_REASON) };
}

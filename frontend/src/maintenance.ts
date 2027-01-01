import type { AlwaysJoin } from "../../shared/server.ts";
import { ownLine, type Announce } from "./countdown";
import de from "./i18n/de.json";
import en from "./i18n/en.json";
import { isPlayerName, MAX_REASON, samePlayer } from "./playerName";

export type { AlwaysJoin } from "../../shared/server.ts";

/** Who can join during maintenance, and what everyone else reads. An empty message means the standard one. */
export type MaintenancePlan = { players: string[]; message: string };
/** operators and admins are all there are, also while they do not get in. The language is the one the game's chat uses. */
export type Maintenance = MaintenancePlan & { always: AlwaysJoin; operators: string[]; admins: string[]; language: Announce["language"] };

export const MAX_PLAYERS = 50;

export const standardMessage = (language: Announce["language"]) => ({ en, de })[language].maintenance.game;

const has = (names: string[], name: string) => names.some((other) => samePlayer(other, name));
type Rules = Pick<Maintenance, "players" | "always" | "operators" | "admins">;
/** The one rule for who can join during maintenance. A ban always wins. */
export const mayJoin = ({ players, always, operators, admins }: Rules, banned: { player: string }[], name: string) =>
  !banned.some((ban) => samePlayer(ban.player, name)) && (has(players, name) || (always.operators && has(operators, name)) || (always.admins && has(admins, name)));

/** Being an operator is all that lets them in. */
export const onlyAsOperator = (rules: Rules, banned: { player: string }[], name: string) => mayJoin(rules, banned, name) && !mayJoin({ ...rules, operators: [] }, banned, name);

/** Each name once, whatever its letter case. */
export const once = (names: string[]) => names.filter((name, i) => names.findIndex((other) => samePlayer(other, name)) === i);
/** Everyone who can join. */
export const guests = (rules: Rules, banned: { player: string }[]) => once([...rules.operators, ...rules.admins, ...rules.players]).filter((name) => mayJoin(rules, banned, name));

/** Which text of maintenance.who fits. */
export const openTo = ({ operators, admins }: AlwaysJoin) => (operators ? (admins ? "both" : "operators") : admins ? "admins" : "picked");

/** As it is stored. Throws on what no form sends. */
export function checkPlan({ players, message }: MaintenancePlan): MaintenancePlan {
  if (!Array.isArray(players) || players.length > MAX_PLAYERS || !players.every((name) => typeof name === "string" && isPlayerName(name))) throw new Error("Not a list of player names");
  if (typeof message !== "string") throw new Error("The message is text");
  return { players: once(players), message: ownLine(message, MAX_REASON) };
}

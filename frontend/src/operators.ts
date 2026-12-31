import type { Server } from "./api";
import i18n from "./i18n";
import { samePlayer } from "./playerName";

/** Why nobody can lose operator on it right now, or null when they can. */
export function deopLock({ name, state, restoring }: Server): string | null {
  const why = restoring ? "restoring" : state === "starting" || state === "stopping" ? state : null;
  return why && i18n.t(`operators.locked.${why}`, { name });
}

/** The servers where they are an operator in the game. */
export const operatorOn = (servers: Server[], player: string) => servers.filter(({ operators }) => operators.some((name) => samePlayer(name, player)));

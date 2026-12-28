import { isPlayerName, samePlayer } from "../../shared/playerName.ts";
import { Refusal } from "./http/errors.ts";
import { OutsideError, type Outside } from "./outside.ts";
import type { Clock } from "./parts.ts";

/** The name as Mojang writes it, and the UUID with dashes, as in Minecraft's own files. */
export type Player = { name: string; uuid: string };

export type Mojang = {
  /** Who has this name now. Refuses with invalid, noSuchPlayer, wait or mojangDown. */
  playerCalled(name: string): Promise<Player>;
};

/** Lookups in a minute, for the whole install: Mojang shuts out an address that asks too much. */
export const LOOKUPS = 30;
const MINUTE = 60_000;

/** The one place that asks Mojang for players, so that everyone shares its limit. steady is the monotonic clock. */
export function createMojang(outside: Outside, steady: Clock): Mojang {
  /** When the last ones were, oldest first. */
  let asked: number[] = [];

  return {
    async playerCalled(name) {
      if (!isPlayerName(name)) throw new Refusal("invalid");
      const now = steady();
      asked = asked.filter((time) => now - time < MINUTE);
      if (asked.length >= LOOKUPS) throw new Refusal("wait", Math.ceil(asked[0] + MINUTE - now));
      asked.push(now);
      const body = await outside(`https://api.minecraftservices.com/minecraft/profile/lookup/name/${name}`, "application/json").catch((error: unknown) => {
        throw error instanceof OutsideError ? new Refusal("mojangDown") : error;
      });
      if (!body) throw new Refusal("noSuchPlayer");
      const player = playerIn(body);
      if (!player || !samePlayer(player.name, name)) throw new Refusal("mojangDown");
      return player;
    },
  };
}

function playerIn(body: Buffer): Player | null {
  try {
    const { id, name } = JSON.parse(String(body));
    const parts = typeof id === "string" && /^([\da-f]{8})([\da-f]{4})([\da-f]{4})([\da-f]{4})([\da-f]{12})$/i.exec(id);
    return parts && isPlayerName(name) ? { name, uuid: parts.slice(1).join("-").toLowerCase() } : null;
  } catch {
    return null;
  }
}

import { isPlayerName, samePlayer } from "../../shared/playerName.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import { OutsideError, type Outside } from "./outside.ts";
import type { Clock } from "./parts.ts";

/** The name as Mojang writes it, and the UUID with dashes, as in Minecraft's own files. */
export type Player = { name: string; uuid: string };

export type Mojang = {
  /** Who has this name now. Refuses with invalid, noSuchPlayer, wait or mojangDown. by: the account that asks, which then has a limit of its own. */
  playerCalled(name: string, by?: string): Promise<Player>;
  /** The name this id has now. Refuses and counts in the same way. */
  nameOf(uuid: string, by?: string): Promise<string>;
};

/** Lookups in a minute, for the whole install: Mojang shuts out an address that asks too much. */
export const LOOKUPS = 30;
/** Of these for one account, so that it does not use up those of everyone. */
export const LOOKUPS_EACH = 10;
const MINUTE = 60_000;

/** The one place that asks Mojang for players, so that everyone shares its limit. steady is the monotonic clock. */
export function createMojang(outside: Outside, steady: Clock): Mojang {
  /** When the last ones were, oldest first. */
  let asked: { at: number; by?: string }[] = [];

  async function look(what: string, by?: string): Promise<Player> {
    const now = steady();
    asked = asked.filter(({ at }) => now - at < MINUTE);
    const own = by === undefined ? [] : asked.filter((one) => one.by === by);
    const first = asked.length >= LOOKUPS ? asked[0] : own.length >= LOOKUPS_EACH ? own[0] : null;
    if (first) throw new Refusal("wait", Math.ceil(first.at + MINUTE - now));
    asked.push({ at: now, by });
    const body = await outside(`https://api.minecraftservices.com/minecraft/profile/lookup/${what}`, "application/json").catch((error: unknown) => {
      throw error instanceof OutsideError ? new Refusal("mojangDown") : error;
    });
    if (!body) throw new Refusal("noSuchPlayer");
    const player = playerIn(body);
    if (!player) throw new Refusal("mojangDown");
    return player;
  }

  return {
    async playerCalled(name, by) {
      if (!isPlayerName(name)) throw new Refusal("invalid");
      const player = await look(`name/${name}`, by);
      if (!samePlayer(player.name, name)) throw new Refusal("mojangDown");
      return player;
    },
    async nameOf(uuid, by) {
      if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(uuid)) throw new Refusal("invalid");
      const player = await look(uuid.replaceAll("-", ""), by);
      if (player.uuid !== uuid) throw new Refusal("mojangDown");
      return player.name;
    },
  };
}

/** Whoever was seen on a server is known by the name that Mojang gives for them now. */
export function noteNames(db: Db, mojang: Mojang): Mojang {
  // Through the servers, so that the key finds them.
  const save = db.prepare("UPDATE seenPlayers SET nameBefore = name, name = @name WHERE server IN (SELECT id FROM servers) AND uuid = @uuid AND name <> @name");
  return {
    async playerCalled(...asked) {
      const player = await mojang.playerCalled(...asked);
      save.run(player);
      return player;
    },
    async nameOf(uuid, by) {
      const name = await mojang.nameOf(uuid, by);
      save.run({ uuid, name });
      return name;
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

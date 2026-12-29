import type { Server } from "./api";
import { samePlayer } from "./playerName";

type Behind = Pick<Server, "banned" | "discordNames">;

/** A ban counts for the name and for the Discord person who joined with it. That goes for every way to join. discord: who asks, if anyone knows. */
export const isShutOut = ({ banned, discordNames }: Behind, name: string, discord?: string | null) =>
  banned.some(({ player }) => samePlayer(player, name) || (discord != null && discordNames.some((known) => samePlayer(known.player, player) && known.discord === discord)));

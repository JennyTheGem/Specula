import { modFolder } from "../../shared/mods.ts";
import { isHeld, isStopped } from "./actions";
import type { Server } from "./api";
import i18n from "./i18n";
import { useStore } from "./store";

/** "Mods" or "Plugins". */
export const modKind = ({ type }: Pick<Server, "type">) => i18n.t(`mods.kind.${modFolder(type) ?? "mods"}`);

/** As "12 MB", never 0. */
export const modSize = (bytes: number) => `${(Math.max(bytes, 100_000) / 1_000_000).toLocaleString(i18n.resolvedLanguage, { maximumFractionDigits: bytes < 10_000_000 ? 1 : 0 })} MB`;

/** Why its mods cannot be changed right now, or null when they can. */
export function modsLock(server: Server): string | null {
  const { name, state, backingUp, restoring } = server;
  if (isStopped(server) && !isHeld(server)) return null;
  return i18n.t(`mods.locked.${restoring ? "restoring" : backingUp ? "backingUp" : (state as "online" | "starting" | "stopping")}`, { name, kind: modKind(server) });
}

/** The same for the server as it is by now. */
export function lockNow(serverId: string) {
  const server = useStore.getState().servers.find(({ id }) => id === serverId);
  return server ? modsLock(server) : null;
}

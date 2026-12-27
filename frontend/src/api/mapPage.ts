import type { Server } from "./types";

/** players: strangers see them on the map, also on the one of the status page. */
export type MapPage = { public: boolean; players: boolean };
export const DEFAULT_MAP_PAGE: MapPage = { public: false, players: false };

/** map is null while there is none. member: the visitor can see the server in the app. */
export type PublicMap = { name: string; accent: string | null; map: string | null; member: boolean };

export function checkMapPage(page: MapPage): MapPage {
  if (typeof page.public !== "boolean" || typeof page.players !== "boolean") throw new Error("A switch is on or off");
  return { public: page.public, players: page.players };
}

/** The map as strangers get it. The real one leaves the players out of its data, the sample goes by its address. */
export const strangersMap = ({ map }: Server, { players }: MapPage) => (players ? map : (map?.replace("&players", "") ?? null));

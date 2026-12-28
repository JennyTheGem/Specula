export * from "../../shared/playerName.ts";
/** Of a kick or a ban. */
export const MAX_REASON = 200;
export const playerPath = (serverId: string, name: string) => `/servers/${serverId}/players/${encodeURIComponent(name)}`;

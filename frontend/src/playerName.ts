export * from "../../shared/playerName.ts";
export const playerPath = (serverId: string, name: string) => `/servers/${serverId}/players/${encodeURIComponent(name)}`;

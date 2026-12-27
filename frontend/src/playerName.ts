/** Minecraft's own rule for names. */
export const isPlayerName = (name: string) => /^\w{3,16}$/.test(name);
/** Minecraft names ignore case. */
export const samePlayer = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const playerPath = (serverId: string, name: string) => `/servers/${serverId}/players/${encodeURIComponent(name)}`;

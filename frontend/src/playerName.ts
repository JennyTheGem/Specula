/** Minecraft's own rule for names. */
export const isPlayerName = (name: string) => /^\w{3,16}$/.test(name);

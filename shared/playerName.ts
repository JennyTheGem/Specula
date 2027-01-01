/** Minecraft's own rule for names. */
export const isPlayerName = (name: unknown) => typeof name === "string" && /^\w{3,16}$/.test(name);
/** The shape of any name that may go into a command, also one the server gave: a Bedrock player can be .Steve, 16 letters with the dot. Never @a, that is everyone. */
export const isServerName = (name: unknown) => typeof name === "string" && /^(?!.{17})\.?\w+$/.test(name);
/** The longest reason of a kick or a ban. */
export const MAX_REASON = 200;
/** Minecraft names ignore case. */
export const samePlayer = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

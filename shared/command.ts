/** In bytes. Minecraft closes its RCON line when a packet comes in two pieces: it reads 1460 bytes at most, and a network without segmentation offload splits over 1448 (less with IPv6). */
export const MAX_COMMAND_BYTES = 1400;

/** As the command line sends it. A pasted tab, or a sign nobody sees, is meant as a space. Only a new line stays, it is no command. */
export const tidyCommand = (text: string) => text.replace(/(?![\r\n])\p{Cc}|[\u2028\u2029]/gu, " ").trim().replace(/^\//, "");
/** A tidied command as it was typed. One of a mod can keep a slash of its own, typed as "//wand". */
export const asTyped = (command: string) => (command.startsWith("/") ? `/${command}` : command);

/** Why Minecraft cannot take a tidied command: it is not one line of text, or too long. */
export function lineProblem(command: unknown): "command" | "long" | null {
  if (typeof command !== "string" || command === "" || /[\p{Cc}\u2028\u2029]/u.test(command)) return "command";
  // No letter takes less than a byte, so an endless text is never encoded.
  return command.length > MAX_COMMAND_BYTES || new TextEncoder().encode(asTyped(command)).length > MAX_COMMAND_BYTES ? "long" : null;
}

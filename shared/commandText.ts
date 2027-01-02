// The one way for names and texts into a command of Minecraft.
import { MAX_COMMAND_BYTES } from "./command.ts";
import { isPlayerName, isServerName } from "./playerName.ts";
import { canBeSeen, plain } from "./text.ts";

/** Newer versions refuse the whole command when its text is longer, in UTF-16 units. */
const MAX_UNITS = 256;
/** Nobody sees it, and behind an @ it leaves no selector. Minecraft draws U+200B as a box. */
const BREAK = "\u200c";

/** One line, without halves of a character: nothing can send those. */
const line = (text: string, max: number) => plain(text.replace(/\p{Cs}/gu, ""), max);

/** The start of the text that has room, in whole characters. */
function fit(text: string, room: number, size: (letter: string) => number) {
  let end = 0;
  for (const letter of text) {
    room -= size(letter);
    if (room < 0) break;
    end += letter.length;
  }
  return text.slice(0, end).trimEnd();
}

/** The reason of a kick or a ban, Minecraft searches it for selectors. What the chat says goes through tellAll. Empty when nothing of it can be seen. */
export function safeText(text: string) {
  const typed = line(text, MAX_UNITS);
  return canBeSeen(typed) ? fit(typed, MAX_UNITS, (letter) => (letter === "@" ? 2 : letter.length)).replaceAll("@", `@${BREAK}`) : "";
}
/**
 * The way back, for a reason from banned-players.json. Takes one sign behind each @ and no other: Persian needs them inside its words.
 * A long reason was cut. To see whether a ban is still ours, compare the file with safeText of the kept reason. Without a reason the file has none, or "Banned by an operator." in older versions.
 */
export const typedText = (safe: string) => safe.replaceAll(`@${BREAK}`, "@");

const bytes = (text: string) => new TextEncoder().encode(text).length;
/** A line in everyone's chat. Minecraft looks for no selectors in here, so the text stays as it is. */
export function tellAll(text: string) {
  const command = (words: string) => `tellraw @a ${JSON.stringify({ text: words })}`;
  const room = MAX_COMMAND_BYTES - bytes(command(""));
  return command(fit(line(text, room), room, (letter) => bytes(JSON.stringify(letter)) - 2));
}

/**
 * A command about one player. All of them take @a for the name, so one that does not fit throws.
 * from: "typed" by a person, or a name the "server" gave, which can be .Steve.
 */
export function playerCommand(command: "kick" | "ban", name: string, from: "typed" | "server", reason: string): string;
export function playerCommand(command: "pardon" | "whitelist add" | "whitelist remove" | "op" | "deop", name: string, from: "typed" | "server"): string;
export function playerCommand(command: string, name: string, from: "typed" | "server", reason = "") {
  if (!(from === "server" ? isServerName : isPlayerName)(name)) throw new Error("Not a player name");
  return `${command} ${name} ${safeText(reason)}`.trimEnd();
}

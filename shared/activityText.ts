// What the activity log keeps of text that people typed, for the backend and the sample.
import { plain } from "./text.ts";

const MAX_COMMAND = 200;

// Minecraft's own commands whose arguments everyone in the game may know. Private messages (msg, tell, w, teammsg, tm, tellraw, title) are left out on purpose.
const OPEN = new Set(
  "advancement attribute ban ban-ip banlist bossbar clear clone damage data datapack debug defaultgamemode deop difficulty effect enchant execute experience fill fillbiome forceload function gamemode gamerule give help item kick kill list locate loot me op pardon pardon-ip particle place playsound publish random recipe reload return ride rotate save-all save-off save-on say schedule scoreboard seed setblock setidletimeout setworldspawn spawnpoint spectate spreadplayers stop stopsound summon tag team teleport tick time tp transfer trigger weather whitelist worldborder xp".split(" "),
);

/** Free text without web addresses: one can be a private link. */
export const unlinked = (text: string) =>
  text
    .split(" ")
    .map((word) => (/:\/\/|\w\.[^\s.:/?#]+(:\d+)?[/?#]./.test(word) ? "…" : word))
    .join(" ");

/** The rule for commands: arguments stay only behind one of Minecraft's own that carries no secret. Behind any other, such as /login of a mod, they are cut, also after "run". */
export function commandText(typed: string) {
  const words = plain(typed, 2000).replace(/^\//, "").split(/\s+/);
  const secret = words.findIndex((word, i) => (i === 0 || words[i - 1].toLowerCase() === "run") && !OPEN.has(word.toLowerCase().replace(/^\/?(minecraft:)?/, "")));
  const text = unlinked((secret === -1 || secret === words.length - 1 ? words : [...words.slice(0, secret + 1), "…"]).join(" "));
  return text.length > MAX_COMMAND ? `${plain(text, MAX_COMMAND)}…` : text;
}

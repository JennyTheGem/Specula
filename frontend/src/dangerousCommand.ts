export type Danger = "stop" | "op" | "whitelist" | "save" | "everyone" | "all";

/** Harmless with one name, not with everyone. A title or a gift for all is fine. */
const HITS = new Set(["kick", "ban", "kill", "clear", "damage", "deop", "gamemode", "tp", "teleport", "whitelist"]);
/** A selector can have spaces in its brackets. */
const WORDS = /(?:\[(?:[^[\]]|\[[^[\]]*\])*\]|\S)+/g;
/** Only one, or only one kind of things, such as dropped items. */
const FEW = /[[,](?:limit=1(?!\d)|name=(?!!)|type=(?!!|(?:minecraft:)?player\b))/;
const PLAYERS = /^@a|[[,]type=(?:minecraft:)?player\b/;

/** What a command does that is hard to take back, null for all others. It only decides about the question: who may send commands may send any. */
export function dangerOf(text: string): Danger | null {
  // Minecraft takes a second slash off too, and Paper does not care about capitals.
  let words = (text.replace(/^[\s/]+/, "").toLowerCase().match(WORDS) ?? []).map((word) => word.replace(/\s/g, "").replace(/^minecraft:/, ""));
  // What it runs in the end counts: execute as @a run kill @s.
  let self = "";
  while (/^(execute|return)$/.test(words[0]) && words.includes("run")) {
    const at = words.indexOf("run");
    self = words.slice(0, at).findLast((word, i, all) => all[i - 1] === "as" && !/^(positioned|rotated)$/.test(all[i - 2]) && !/^@s\b/.test(word)) ?? self;
    words = words.slice(at + 1);
  }
  const [name = "", ...rest] = words;
  if (name === "stop") return "stop";
  if (name === "op" && rest.length) return "op";
  if (name === "whitelist" && rest[0] === "off") return "whitelist";
  if (name === "save-off") return "save";
  if (!HITS.has(name) || (name === "whitelist" && rest[0] !== "remove")) return null;
  // Only a place: whoever runs it goes there.
  const goes = /^(tp|teleport)$/.test(name) && (rest.length === 1 || rest.length === 3);
  const named = goes ? "@s" : (rest[name === "gamemode" || name === "whitelist" ? 1 : 0] ?? "@s");
  const target = /^@s\b/.test(named) ? self : named;
  if (!/^@[ae]\b/.test(target) || FEW.test(target)) return null;
  return PLAYERS.test(target) ? "everyone" : "all";
}

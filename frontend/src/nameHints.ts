import type { Server } from "./api";
import { isServerName } from "./playerName";

const MAX_NAMES = 6;

/** Of its row. By name: a new one behind the highlight is read out. */
export const nameId = (list: string, name: string) => `${list}-${name}`;

/** The names that go on from the word at the cursor, and where that word lies. Null when there is nothing to offer.
 * keep: the highlighted name, which stays when others push it past the last row. */
export function nameHints(text: string, cursor: number, { online, whitelist, banned }: Pick<Server, "online" | "whitelist" | "banned">, keep?: string) {
  const from = cursor - /\S*$/.exec(text.slice(0, cursor))![0].length;
  const to = cursor + /^\S*/.exec(text.slice(cursor))![0].length;
  const before = text.slice(0, from).replace(/^[\s/]+/, "");
  if (from === cursor || !before) return null;
  const word = text.slice(from, to);
  const pool = /^(?:minecraft:)?pardon\s/i.test(before) ? banned.map((ban) => ban.player) : [...online.map((player) => player.name), ...whitelist];
  const fits = new Map<string, string>();
  for (const name of pool) {
    const key = name.toLowerCase();
    if (key.startsWith(word.toLowerCase()) && !fits.has(key) && isServerName(name)) fits.set(key, name);
  }
  const all = [...fits.values()];
  if (!all.length || (all.length === 1 && all[0] === word)) return null;
  const names = all.slice(0, MAX_NAMES);
  if (keep !== undefined && !names.includes(keep) && all.includes(keep)) names[MAX_NAMES - 1] = keep;
  return { from, to, names };
}

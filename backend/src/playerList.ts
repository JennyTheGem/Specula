import { isServerName } from "../../shared/playerName.ts";

export type Listed = { uuid: string; name: string };

/** More is a server that invents them. */
const MOST = 1000;
/** "There are 1 of a max of 20 players online: ", up to 1.15.2 "of a max 20", up to 1.12.2 "There are 1/20 players online:" with the names right behind it or in the next line. */
const HEAD = /^\s*There are (\d{1,9})(?:\/\d+| of a max(?: of)? \d+) players online:?/;
const ENTRY = /^(\S+) \(([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\)$/i;

/** Whether the server knows the command, also when nobody can be read from its answer. */
export const isPlayerList = (answer: string) => HEAD.test(answer);

/** Who plays, from the answer to `list uuids`. What is no name or has no id is left out. Null when it says nothing for sure: another text, cut off, too many, or only people it cannot name. */
export function readPlayerList(answer: string): Listed[] | null {
  const head = HEAD.exec(answer);
  const count = Number(head?.[1]);
  if (!head || count > MOST) return null;
  const entries = answer.slice(head[0].length).split(", ").map((entry) => entry.trim()).filter(Boolean);
  if (entries.length > MOST || entries.length < count) return null;
  const listed = new Map<string, Listed>();
  for (const entry of entries) {
    const [, name, id] = ENTRY.exec(entry) ?? [];
    if (!isServerName(name)) continue;
    const uuid = id.toLowerCase();
    listed.set(uuid, { uuid, name });
  }
  return listed.size > count || (count > 0 && !listed.size) ? null : [...listed.values()];
}

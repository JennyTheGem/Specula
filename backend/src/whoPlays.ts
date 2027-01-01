import type { Db } from "./db.ts";
import type { Listed } from "./playerList.ts";

/** One in servers.online. */
export type Playing = Listed & { joinedAt: number };

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** For each server. One that invents names would fill the database. */
const NEW_A_DAY = 1000;

/** Everyone who was ever seen there stays known by their id. */
function saveSeen(db: Db, server: string, listed: Listed[], at: number) {
  const find = db.prepare<[string, string], { name: string; lastSeen: number }>("SELECT name, lastSeen FROM seenPlayers WHERE server = ? AND uuid = ?");
  const update = db.prepare("UPDATE seenPlayers SET name = ?, lastSeen = ? WHERE server = ? AND uuid = ?");
  const add = db.prepare("INSERT INTO seenPlayers (server, uuid, name, firstSeen, lastSeen) VALUES (?, ?, ?, ?, ?)");
  let left: number | null = null;
  for (const { uuid, name } of listed) {
    const seen = find.get(server, uuid);
    if (seen) {
      // Not with every answer. The clock can be set back.
      if (seen.name !== name || Math.abs(at - seen.lastSeen) >= MINUTE) update.run(name, at, server, uuid);
      continue;
    }
    left ??= NEW_A_DAY - db.prepare<[string, number], number>("SELECT count(*) FROM seenPlayers WHERE server = ? AND firstSeen > ?").pluck().get(server, at - DAY)!;
    if (left-- > 0) add.run(server, uuid, name, at, at);
  }
}

/** Writes who plays on a server now, the newest first. Whether that is different from before. Inside a change. */
export function notePlayers(db: Db, server: string, listed: Listed[], at: number): boolean {
  const kept = db.prepare<[string], string | null>("SELECT online FROM servers WHERE id = ? AND removedAt IS NULL").pluck().get(server);
  if (kept === undefined) return false;
  saveSeen(db, server, listed, at);
  const before: Playing[] = kept === null ? [] : JSON.parse(kept);
  const names = new Map(listed.map(({ uuid, name }) => [uuid, name]));
  const stayed = before.filter(({ uuid }) => names.has(uuid)).map((one) => ({ ...one, name: names.get(one.uuid)! }));
  const known = new Set(stayed.map(({ uuid }) => uuid));
  const joined = listed.filter(({ uuid }) => !known.has(uuid)).map((one) => ({ ...one, joinedAt: at }));
  const online = JSON.stringify([...joined, ...stayed]);
  if (online === kept) return false;
  db.prepare("UPDATE servers SET online = ? WHERE id = ?").run(online, server);
  return true;
}

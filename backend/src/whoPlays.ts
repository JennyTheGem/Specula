import type { Db } from "./db.ts";
import type { Listed } from "./playerList.ts";

/** One in servers.online. */
export type Playing = Listed & { joinedAt: number };

/** Writes who plays on a server now, the newest first. Whether that is different from before. Inside a change. */
export function notePlayers(db: Db, server: string, listed: Listed[], at: number): boolean {
  const kept = db.prepare<[string], string | null>("SELECT online FROM servers WHERE id = ? AND removedAt IS NULL").pluck().get(server);
  if (kept === undefined) return false;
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

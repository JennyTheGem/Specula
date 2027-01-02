import { samePlayer } from "../../shared/playerName.ts";
import type { ServerState } from "../../shared/server.ts";
import type { Db } from "./db.ts";
import type { Listed } from "./playerList.ts";
import { visitWriter } from "./visits.ts";

/** One in servers.online. */
export type Playing = Listed & { joinedAt: number };

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** For each server. One that invents names would fill the database. */
const NEW_A_DAY = 1000;

/** Who a page shows as playing, null while that is not known. Who played before Specula started again shows only once the server said so. */
export function shownPlaying({ state, online }: { state: ServerState; online: string | null }): Playing[] | null {
  if (state === "offline" || state === "crashed") return [];
  return state === "starting" || online === null ? null : JSON.parse(online);
}

/** The ids of everyone who shows as playing under this name, on the servers that whoever asks may see. The lists of the others are not touched: how long it takes would tell. */
export function playingAs(db: Db, name: string, maySee: (server: string) => boolean): string[] {
  const servers = db.prepare<[], string>("SELECT id FROM servers WHERE removedAt IS NULL").pluck().all().filter(maySee);
  // Each face asks this, so only a list with the name in it is read.
  const find = db.prepare<[string, string], { state: ServerState; online: string }>("SELECT state, online FROM servers WHERE id = ? AND instr(lower(online), ?)");
  return servers.flatMap((server) => {
    const row = find.get(server, `"name":"${name.toLowerCase()}"`);
    return ((row && shownPlaying(row)) ?? []).filter((one) => samePlayer(one.name, name)).map(({ uuid }) => uuid);
  });
}

/** Everyone who was ever seen there stays known by their id, with their visits. Whoever is new or came back needs a face, but not one over the limit. */
function saveSeen(db: Db, server: string, listed: Listed[], at: number, before: Playing[], needsFace: (uuid: string) => void) {
  const stayed = new Map(before.map(({ uuid, joinedAt }) => [uuid, joinedAt]));
  const visits = visitWriter(db, server, at);
  const find = db.prepare<[string, string], { name: string; lastSeen: number }>("SELECT name, lastSeen FROM seenPlayers WHERE server = ? AND uuid = ?");
  const update = db.prepare("UPDATE seenPlayers SET nameBefore = iif(name = @name, nameBefore, name), name = @name, lastSeen = @at WHERE server = @server AND uuid = @uuid");
  const add = db.prepare("INSERT INTO seenPlayers (server, uuid, name, firstSeen, lastSeen) VALUES (?, ?, ?, ?, ?)");
  let left: number | null = null;
  for (const { uuid, name } of listed) {
    const seen = find.get(server, uuid);
    if (seen) {
      // Not with every answer. The clock can be set back.
      const isDue = seen.name !== name || Math.abs(at - seen.lastSeen) >= MINUTE;
      if (isDue) update.run({ name, at, server, uuid });
      if (isDue || !stayed.has(uuid)) visits.here(uuid, stayed.get(uuid) ?? at);
      if (!stayed.has(uuid)) needsFace(uuid);
      continue;
    }
    left ??= NEW_A_DAY - db.prepare<[string, number], number>("SELECT count(*) FROM seenPlayers WHERE server = ? AND firstSeen > ?").pluck().get(server, at - DAY)!;
    if (left-- <= 0) continue;
    add.run(server, uuid, name, at, at);
    visits.here(uuid, stayed.get(uuid) ?? at);
    needsFace(uuid);
  }
  const here = new Set(listed.map(({ uuid }) => uuid));
  for (const { uuid, joinedAt } of before) {
    if (here.has(uuid)) continue;
    // After a longer silence nobody knows when they left, such as when Specula was off.
    const seen = find.get(server, uuid);
    if (seen && at - seen.lastSeen < 2 * MINUTE) visits.left(uuid, joinedAt);
  }
}

/** Writes who plays on a server now, the newest first. Whether that is different from before. Inside a change. */
export function notePlayers(db: Db, server: string, listed: Listed[], at: number, needsFace: (uuid: string) => void): boolean {
  const kept = db.prepare<[string], string | null>("SELECT online FROM servers WHERE id = ? AND removedAt IS NULL").pluck().get(server);
  if (kept === undefined) return false;
  const before: Playing[] = kept === null ? [] : JSON.parse(kept);
  saveSeen(db, server, listed, at, before, needsFace);
  const names = new Map(listed.map(({ uuid, name }) => [uuid, name]));
  const stayed = before.filter(({ uuid }) => names.has(uuid)).map((one) => ({ ...one, name: names.get(one.uuid)! }));
  const known = new Set(stayed.map(({ uuid }) => uuid));
  const joined = listed.filter(({ uuid }) => !known.has(uuid)).map((one) => ({ ...one, joinedAt: at }));
  const online = JSON.stringify([...joined, ...stayed]);
  if (online === kept) return false;
  db.prepare("UPDATE servers SET online = ? WHERE id = ?").run(online, server);
  return true;
}

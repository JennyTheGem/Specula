import type { Db } from "./db.ts";
import { forgetRconPassword } from "./serverProperties.ts";

/** What becomes of each table with a column for a server when one is removed. A new table needs its line, a test looks for it. null: it stays. */
export const ABOUT_SERVERS: Record<string, string | null> = {
  roles: "DELETE FROM roles WHERE server = ?",
  settings: "DELETE FROM settings WHERE server = ?",
  commands: "DELETE FROM commands WHERE server = ?",
  joinLinks: "DELETE FROM joinLinks WHERE server = ?",
  joinRequests: "DELETE FROM joinRequests WHERE server = ?",
  whitelist: "DELETE FROM whitelist WHERE server = ?",
  seenPlayers: "DELETE FROM seenPlayers WHERE server = ?",
  visits: "DELETE FROM visits WHERE server = ?",
  discordNames: "DELETE FROM discordNames WHERE server = ?",
  declines: "DELETE FROM declines WHERE server = ?",
  joinAnswers: "DELETE FROM joinAnswers WHERE server = ?",
  bans: "DELETE FROM bans WHERE server = ?",
  banTries: "DELETE FROM banTries WHERE server = ?",
  playerMessages: "DELETE FROM playerMessages WHERE server = ?",
  operators: "DELETE FROM operators WHERE server = ?",
  maintenance: "DELETE FROM maintenance WHERE server = ?",
  playHours: "DELETE FROM playHours WHERE server = ?",
  // Who did what stays for its 90 days.
  activity: null,
  // The bot needs these rows to delete the channel in Discord.
  botChannels: null,
  // As their files.
  backups: null,
};

/** Removes a server from the database, inside the change that decided it. Its row stays, so that its id never comes back. World and backups stay too. */
export function forgetServer(db: Db, id: string, at: number) {
  db.prepare("UPDATE servers SET removedAt = ?, ranWith = NULL, online = NULL WHERE id = ?").run(at, id);
  for (const sql of Object.values(ABOUT_SERVERS)) if (sql) db.prepare(sql).run(id);
  forgetRconPassword(db, id);
}

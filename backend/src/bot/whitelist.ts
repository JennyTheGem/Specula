import type { Wanted } from "../../../shared/bot.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { readSettings } from "../settings.ts";

/** Where /whitelist works now, by the rules of makeLink in joinLinks.ts. Also Discord servers the bot has not told of yet: else a new login would take the command away and make it again. */
export function whitelistNow(db: Db, config: Config): Wanted["whitelist"] {
  if (config.publicUrl === null) return [];
  const guilds = new Map<string, { id: string; name: string }[]>();
  for (const server of db.prepare<[], { id: string; name: string }>("SELECT id, name FROM servers WHERE removedAt IS NULL ORDER BY createdAt, rowid").all()) {
    const { guild, whitelist } = readSettings(db, server.id).discord;
    if (guild !== null && whitelist) guilds.set(guild, [...(guilds.get(guild) ?? []), server]);
  }
  return [...guilds].map(([guild, servers]) => ({ guild, servers }));
}

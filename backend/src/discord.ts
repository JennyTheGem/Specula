import type { FastifyInstance } from "fastify";
import type { DiscordBot } from "../../shared/bot.ts";
import { botFor } from "../../shared/visible.ts";
import type { Parts } from "./parts.ts";
import { readSettings } from "./settings.ts";

/** The bot with the Minecraft servers that belong to each of its Discord servers, as if everyone could see all of it. Null without a token. */
function botNow({ db, bot }: Parts): DiscordBot | null {
  const seen = bot.seen();
  if (!seen) return null;
  const tied = new Map<string, string[]>(seen.guilds.map(({ id }) => [id, []]));
  for (const server of db.prepare<[], string>("SELECT id FROM servers WHERE removedAt IS NULL ORDER BY createdAt, rowid").pluck().all()) {
    const { guild } = readSettings(db, server).discord;
    if (guild !== null) tied.get(guild)?.push(server);
  }
  return { ...seen, guilds: seen.guilds.map((guild) => ({ ...guild, servers: tied.get(guild.id)! })) };
}

/** The one Discord bot of the install, for the pages. */
export function discord(app: FastifyInstance, parts: Parts) {
  app.get("/api/discord", { config: { access: "manager" } }, async ({ me }): Promise<DiscordBot | null> => botFor(me!.account, botNow(parts)));
}

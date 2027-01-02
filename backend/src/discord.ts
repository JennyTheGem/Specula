import type { FastifyInstance } from "fastify";
import type { DiscordBot } from "../../shared/bot.ts";
import { isBotToken } from "../../shared/text.ts";
import { botFor } from "../../shared/visible.ts";
import { askAgain } from "./auth/gate.ts";
import { bodyOf } from "./auth/signIn.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { readSettings } from "./settings.ts";

/** The bot with the Minecraft servers that belong to each of its Discord servers, as if everyone could see all of it. Null without a token. */
function botNow({ db, bot, config }: Parts): DiscordBot | null {
  const seen = bot.seen();
  if (!seen) return null;
  const tied = new Map<string, string[]>(seen.guilds.map(({ id }) => [id, []]));
  for (const server of db.prepare<[], string>("SELECT id FROM servers WHERE removedAt IS NULL ORDER BY createdAt, rowid").pluck().all()) {
    const { guild } = readSettings(db, server).discord;
    if (guild !== null) tied.get(guild)?.push(server);
  }
  return { ...seen, hasAddress: config.publicUrl !== null, guilds: seen.guilds.map((guild) => ({ ...guild, servers: tied.get(guild.id)! })) };
}

/** So long what the bot does is gathered before the pages hear of it: one that comes and goes must not make each of them ask all the time. What a person did goes out at once. */
export const GATHER = 1000;

/** Tells the pages when botNow is different, whatever the reason. The one place that sends this event. */
function news(app: FastifyInstance, parts: Parts) {
  const { bot, live } = parts;
  const textNow = () => JSON.stringify(botNow(parts));
  let last = textNow();
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  const send = (now?: string) => {
    clearTimeout(timer);
    timer = undefined;
    try {
      last = now ?? textNow();
      live.send({ type: "discord" });
    } catch (error) {
      // Such as a disk that fails. The next look starts over.
      last = "";
      process.emitWarning(error instanceof Error ? error : String(error));
    }
  };
  const look = (atOnce = false) => {
    // While it waits nothing is read: a large list each time would hold up the pages.
    if (closed || (timer && !atOnce)) return;
    try {
      const now = textNow();
      if (now === last) return;
      if (atOnce) return send(now);
      // It goes out also when all is as before by then: a page can have asked in between.
      timer = setTimeout(send, GATHER).unref();
    } catch (error) {
      process.emitWarning(error instanceof Error ? error : String(error));
    }
  };
  bot.onChange(look);
  live.onLook(look);
  app.addHook("preClose", async () => {
    closed = true;
    clearTimeout(timer);
  });
}

const TOKEN = "/api/discord/token";

/** The one Discord bot of the install, for the pages. */
export function discord(app: FastifyInstance, parts: Parts) {
  const { bot, sessions, log } = parts;
  news(app, parts);

  app.get("/api/discord", { config: { access: "manager" } }, async ({ me }): Promise<DiscordBot | null> => botFor(me!.account, botNow(parts)));

  app.put<{ Body: { token: string } }>(TOKEN, { config: { access: "owner" }, bodyLimit: 2048, schema: bodyOf("token") }, async (request, reply) => {
    const { token } = request.body;
    if (!isBotToken(token)) throw new Refusal("invalid");
    sessions.change(() => {
      // The first one takes nothing away, so it asks for no password.
      const replaces = bot.seen() !== null;
      const { account } = askAgain(parts, request, { confirmed: replaces });
      bot.setToken(token);
      log.add(account, { kind: replaces ? "discordTokenReplaced" : "discordTokenSet" });
    });
    return reply.code(204).send();
  });

  app.delete(TOKEN, { config: { access: "owner" } }, async (request, reply) => {
    sessions.change(() => {
      const isThere = bot.seen() !== null;
      const { account } = askAgain(parts, request, { confirmed: isThere });
      if (!isThere) throw new Refusal("unknown");
      bot.removeToken();
      log.add(account, { kind: "discordTokenRemoved" });
    });
    return reply.code(204).send();
  });
}

import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { BOT_LIMITS, type LinkWish, type MadeLink } from "../../shared/bot.ts";
import type { Invite } from "../../shared/joinPage.ts";
import { isShutOut, MAX_REQUESTS } from "../../shared/joinRequests.ts";
import { publicLook } from "../../shared/pageLook.ts";
import { canBeSeen, plain } from "../../shared/text.ts";
import { ID, object } from "./bot/state.ts";
import type { Db } from "./db.ts";
import { newToken } from "./http/cookies.ts";
import { Refusal, type RefusalCode } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { serverNow } from "./servers.ts";
import { readSettings } from "./settings.ts";

const MINUTE = 60_000;
/** How long a link from Discord works. */
export const LINK_LASTS = 5 * MINUTE;

const hashOf = (token: string) => createHash("sha256").update(token).digest();

/** A LinkWish. */
export const LINK_WISH = { bodyLimit: BOT_LIMITS.link, schema: { body: object({ guild: ID, server: { type: "string" }, discordId: ID, discordName: { type: "string" } }) } };

/** Whether /whitelist works there for this Discord server, as it is now. */
function problemOf(db: Db, server: string, guild: string): RefusalCode | null {
  const there = db.prepare("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL").get(server);
  const { discord } = readSettings(db, server);
  if (!there || discord.guild !== guild) return "notTied";
  return discord.whitelist ? null : "whitelistOff";
}

/** Why this person may not ask right now. The one place that looks at bans and requests: serverNow has none yet, and this works once it does. */
function personProblem({ db, config }: Parts, server: string, discord: string): RefusalCode | null {
  const now = serverNow(db, config, server);
  if (isShutOut(now, null, discord)) return "shutOut";
  // A new one would take the place of their own.
  return now.requests.filter((request) => request.discord !== discord).length >= MAX_REQUESTS ? "requestsFull" : null;
}

/** Makes the link of someone in Discord and ends their older one for this server. Its token is only in what this returns, stored is the hash. */
export function makeLink(parts: Parts, { guild, server, discordId, discordName }: LinkWish): MadeLink {
  const { db, config, clock, sessions } = parts;
  const name = plain(discordName, BOT_LIMITS.userName);
  if (!canBeSeen(name)) throw new Refusal("invalid");
  return sessions.change(() => {
    const problem = problemOf(db, server, guild) ?? (config.publicUrl === null ? "noPublicUrl" : personProblem(parts, server, name));
    if (problem) throw new Refusal(problem);
    const [token, now] = [newToken(), clock()];
    db.prepare("DELETE FROM joinLinks WHERE server = ? AND discordId = ?").run(server, discordId);
    db.prepare("INSERT INTO joinLinks (tokenHash, server, guild, discordId, discordName, createdAt, until) VALUES (?, ?, ?, ?, ?, ?, ?)").run(hashOf(token), server, guild, discordId, name, now, now + LINK_LASTS);
    return { address: `${config.publicUrl}/join/${token}`, server: serverNow(db, config, server).name, until: now + LINK_LASTS };
  });
}

/** Inside the change that took /whitelist away from a server or moved it to another Discord server. */
export const endDiscordLinks = (db: Db, server: string) => void db.prepare("DELETE FROM joinLinks WHERE server = ? AND discordId IS NOT NULL").run(server);

/** Made later than now: the clock was set back, and nobody can tell how old it is. */
const OVER = `(until <= @now OR createdAt > @now + ${MINUTE})`;

/** So often those that are over are deleted: they hold who asked. */
export const CLEAR = MINUTE;
function clearOld({ db, clock, sessions }: Parts) {
  const over = { now: clock() };
  if (db.prepare(`SELECT 1 FROM joinLinks WHERE ${OVER}`).get(over)) sessions.change(() => db.prepare(`DELETE FROM joinLinks WHERE ${OVER}`).run(over));
}

/** What the page of a link shows, read again each time. Looking uses nothing up. A link of the team is unknown here until the team can make some. */
function inviteOf({ db, config, clock }: Parts, token: string): Invite {
  const now = clock();
  const link = db.prepare<[object], { server: string; guild: string; discordName: string; until: number }>(`SELECT server, guild, discordName, until FROM joinLinks WHERE tokenHash = @hash AND guild IS NOT NULL AND NOT ${OVER}`).get({ hash: hashOf(token), now });
  // Unknown, ended and over are the same answer.
  if (!link || problemOf(db, link.server, link.guild)) return { status: "expired" };
  const { name, accent, icon } = serverNow(db, config, link.server);
  const { look, note, texts } = readSettings(db, link.server).join;
  return { status: "open", server: name, accent, icon, discord: link.discordName, direct: false, expiresIn: Math.min(link.until - now, LINK_LASTS), page: { look: publicLook(look), note, texts } };
}

export function joinLinks(app: FastifyInstance, parts: Parts) {
  app.get<{ Params: { token: string } }>("/api/join/:token", { config: { access: "public" } }, async ({ params }): Promise<Invite> => inviteOf(parts, params.token));

  const timer = setInterval(() => {
    try {
      if (parts.db.open) clearOld(parts);
    } catch (error) {
      // Such as a full disk: the next round tries again.
      process.emitWarning(error instanceof Error ? error : String(error));
    }
  }, CLEAR).unref();
  app.addHook("onClose", async () => clearInterval(timer));
}

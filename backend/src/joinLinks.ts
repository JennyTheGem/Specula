import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { BOT_LIMITS, type LinkWish, type MadeLink } from "../../shared/bot.ts";
import { MAX_WAIT_HOURS, type Invite } from "../../shared/joinPage.ts";
import { isShutOut, MAX_REQUESTS, REQUEST_LASTS } from "../../shared/joinRequests.ts";
import { publicLook } from "../../shared/pageLook.ts";
import { samePlayer } from "../../shared/playerName.ts";
import { canBeSeen, plain } from "../../shared/text.ts";
import { ID, object } from "./bot/state.ts";
import type { Db } from "./db.ts";
import { newToken } from "./http/cookies.ts";
import { Refusal, type RefusalCode } from "./http/errors.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";
import { serverNow } from "./servers.ts";
import { readSettings } from "./settings.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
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

type Person = { server: string; discordId: string; discordName: string };
/** Whose names are counted. */
export const personKey = ({ server, discordId }: Pick<Person, "server" | "discordId">) => `${server} ${discordId}`;

/** Whether nobody else can ask there. A new request would take the place of the person's own. */
export const isFull = (db: Db, { server, discordId }: Pick<Person, "server" | "discordId">) =>
  db.prepare<[string, string], number>("SELECT count(*) FROM joinRequests WHERE server = ? AND discordId IS NOT ?").pluck().get(server, discordId)! >= MAX_REQUESTS;

/** nameProblem for the person too: a ban of any player they came in with counts. They are known by their id, as their user name can change and be someone else's tomorrow. */
export function askProblem(parts: Parts, { server, discordId }: Pick<Person, "server"> & { discordId: string | null }, player: Parameters<typeof nameProblem>[2]) {
  // Nobody has an empty one.
  const person = { server, discordId: "", discordName: "" };
  const theirs = parts.db.prepare<[string, string | null], Player>("SELECT uuid, name FROM discordNames WHERE server = ? AND discordId = ?").all(server, discordId);
  return theirs.some((one) => nameProblem(parts, person, one) === "refused") ? "refused" : nameProblem(parts, person, player);
}

/** Why this person may not ask with this name, null for none yet. The one place that looks at bans and the whitelist: serverNow has neither today, and this works once it does. Both hold only names so far. Once they hold UUIDs, that of the lookup counts here, and the Discord person by discordId: a user name can change. */
export function nameProblem({ db, config }: Parts, { server, discordName }: Person, player: { name: string; uuid?: string } | null): "refused" | "listed" | null {
  const now = serverNow(db, config, server);
  if (isShutOut(now, player && player.name, discordName)) return "refused";
  return player && now.whitelist.some((name) => samePlayer(name, player.name)) ? "listed" : null;
}

/** In how many ms someone who was declined can ask again, 0 for now. The wait that is saved now counts, whenever it was. */
function declinedFor({ db, clock }: Pick<Parts, "db" | "clock">, { server, discordId }: Pick<Person, "server" | "discordId">) {
  const at = db.prepare<[string, string], number>("SELECT at FROM declines WHERE server = ? AND discordId = ?").pluck().get(server, discordId);
  const wait = readSettings(db, server).join.waitHours * HOUR;
  return at === undefined ? 0 : Math.min(wait, Math.max(0, at + wait - clock()));
}

/** Why this person gets no link right now. */
function personProblem(parts: Parts, person: Person): Refusal | null {
  if (askProblem(parts, person, null)) return new Refusal("shutOut");
  const declined = declinedFor(parts, person);
  if (declined > 0) return new Refusal("declined", declined);
  const waitFor = parts.names.waitOf(personKey(person));
  if (waitFor > 0) return new Refusal("noNamesLeft", waitFor);
  return isFull(parts.db, person) ? new Refusal("requestsFull") : null;
}

/** Makes the link of someone in Discord and ends their older one for this server. Its token is only in what this returns, stored is the hash. */
export function makeLink(parts: Parts, { guild, server, discordId, discordName }: LinkWish): MadeLink {
  const { db, config, clock, sessions } = parts;
  const name = plain(discordName, BOT_LIMITS.userName);
  if (!canBeSeen(name)) throw new Refusal("invalid");
  return sessions.change(() => {
    const problem = problemOf(db, server, guild) ?? (config.publicUrl === null ? "noPublicUrl" : null);
    const refusal = problem ? new Refusal(problem) : personProblem(parts, { server, discordId, discordName: name });
    if (refusal) throw refusal;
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

/** So often what is over is deleted: it holds who asked. */
export const CLEAR = MINUTE;
function clearOld({ db, config, clock, sessions, live }: Parts) {
  const now = clock();
  const times = { now, since: now - REQUEST_LASTS, ahead: now + MINUTE };
  if (db.prepare(`SELECT 1 FROM joinLinks WHERE ${OVER}`).get({ now })) sessions.change(() => db.prepare(`DELETE FROM joinLinks WHERE ${OVER}`).run({ now }));
  const longest = { ...times, since: now - MAX_WAIT_HOURS * HOUR };
  if (db.prepare("SELECT 1 FROM declines WHERE at <= @since OR at > @ahead").get(longest)) {
    sessions.change(() => {
      db.prepare("DELETE FROM declines WHERE at <= @since").run(longest);
      // The clock was set back: their wait starts now.
      db.prepare("UPDATE declines SET at = @now WHERE at > @ahead").run(longest);
    });
  }
  const servers = db.prepare<[object], string>("SELECT DISTINCT server FROM joinRequests WHERE at <= @since OR at > @ahead").pluck().all(times);
  if (servers.length === 0) return;
  sessions.change(() => {
    db.prepare("DELETE FROM joinRequests WHERE at <= @since").run(times);
    // The clock was set back: its 30 days start now.
    db.prepare("UPDATE joinRequests SET at = @now WHERE at > @ahead").run(times);
    for (const server of servers) live.send({ type: "server", server: serverNow(db, config, server) });
  });
}

export type OpenLink = Person & { guild: string; until: number };

/** A link as it is now, or why it does not work. A link of the team is unknown here until the team can make some. */
export function openLink(parts: Parts, token: string): OpenLink | "expired" | "used" {
  const { db, clock } = parts;
  const link = db.prepare<[object], OpenLink & { used: number }>(`SELECT server, guild, discordId, discordName, until, used FROM joinLinks WHERE tokenHash = @hash AND guild IS NOT NULL AND NOT ${OVER}`).get({ hash: hashOf(token), now: clock() });
  // Unknown, ended and over are the same answer.
  if (!link || problemOf(db, link.server, link.guild)) return "expired";
  if (link.used) return "used";
  // Made before they were declined.
  return declinedFor(parts, link) > 0 ? "expired" : link;
}

/** Inside a change: its request went through, and until its time is over it says so. */
export const useUp = (db: Db, token: string) => void db.prepare("UPDATE joinLinks SET used = used + 1 WHERE tokenHash = ?").run(hashOf(token));
/** Inside a change. A used one keeps saying so. */
export const endLink = (db: Db, token: string) => void db.prepare("DELETE FROM joinLinks WHERE tokenHash = ? AND used = 0").run(hashOf(token));

/** What the page of a link shows, read again each time. Looking uses nothing up. */
function inviteOf(parts: Parts, token: string): Invite {
  const { db, config, clock } = parts;
  const now = clock();
  const link = openLink(parts, token);
  if (typeof link === "string") return { status: link };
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

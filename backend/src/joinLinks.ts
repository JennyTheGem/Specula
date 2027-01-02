import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { BOT_LIMITS, type LinkWish, type MadeLink } from "../../shared/bot.ts";
import { MAX_WAIT_HOURS, type Invite } from "../../shared/joinPage.ts";
import { MAX_REQUESTS, REQUEST_LASTS, waitAfterDecline } from "../../shared/joinRequests.ts";
import { publicLook } from "../../shared/pageLook.ts";
import type { Language } from "../../shared/pageTexts.ts";
import { isPlayerName } from "../../shared/playerName.ts";
import type { JoinNote } from "../../shared/server.ts";
import { canBeSeen, plain } from "../../shared/text.ts";
import { clearMessages } from "./bot/messages.ts";
import { ID, object } from "./bot/state.ts";
import type { Db } from "./db.ts";
import { newToken } from "./http/cookies.ts";
import { Refusal, type RefusalCode } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { serverNow } from "./servers.ts";
import { readSettings } from "./settings.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How long a link from Discord works. */
export const LINK_LASTS = 5 * MINUTE;

export const hashOf = (token: string) => createHash("sha256").update(token).digest();

/** A LinkWish. A player of any kind passes: one that is no name is left out, and the link is made all the same. */
export const LINK_WISH = { bodyLimit: BOT_LIMITS.link, schema: { body: object({ guild: ID, server: { type: "string" }, discordId: ID, discordName: { type: "string" } }, { player: {}, language: { enum: ["en", "de"] } }) } };

/** Whether /whitelist works there for this Discord server, as it is now. */
function problemOf(db: Db, server: string, guild: string | null): RefusalCode | null {
  const there = db.prepare("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL").get(server);
  const { discord } = readSettings(db, server);
  if (!there || discord.guild !== guild) return "notTied";
  return discord.whitelist ? null : "whitelistOff";
}

/** Who asks. Nobody knows who came by a link of the team. */
type Person = { server: string; discordId: string | null; discordName: string | null };
/** Whose names are counted. */
export const personKey = ({ server, discordId }: Pick<Person, "server" | "discordId">) => `${server} ${discordId}`;

/** Whether nobody else can ask there. A new request would take the place of the person's own. */
export const isFull = (db: Db, { server, discordId }: Pick<Person, "server" | "discordId">) =>
  db.prepare<[string, string | null], number>("SELECT count(*) FROM joinRequests WHERE server = ? AND discordId IS NOT coalesce(?, '')").pluck().get(server, discordId)! >= MAX_REQUESTS;

/** nameProblem for the person too: a ban of any player they came in with counts. They are known by their id, as their user name can change and be someone else's tomorrow. */
export function askProblem(parts: Pick<Parts, "db">, { server, discordId }: Pick<Person, "server"> & { discordId: string | null }, player: Parameters<typeof nameProblem>[2]) {
  const isBanned = parts.db.prepare("SELECT 1 FROM discordNames JOIN bans USING (server, uuid) WHERE server = ? AND discordId = ?").get(server, discordId);
  return isBanned ? "refused" : nameProblem(parts, { server }, player);
}

/** Why nobody may ask with this name, null for none. The one place that looks at bans and the whitelist. After the lookup only the UUID counts: someone else can have been called that before. */
export function nameProblem({ db }: Pick<Parts, "db">, { server }: Pick<Person, "server">, player: { name: string; uuid?: string } | null): "refused" | "listed" | null {
  if (!player) return null;
  const { name, uuid } = player;
  const isOn = (list: "bans" | "whitelist") => db.prepare(`SELECT 1 FROM ${list} WHERE server = ? AND ${uuid === undefined ? "name" : "uuid"} = ?`).get(server, uuid ?? name) !== undefined;
  return isOn("bans") ? "refused" : isOn("whitelist") ? "listed" : null;
}

/** In how many ms someone who was declined can ask again, 0 for now and for who came by a link of the team: nobody knows them. The wait that is saved now counts, whenever it was. */
function declinedFor({ db, clock }: Pick<Parts, "db" | "clock">, { server, discordId }: Pick<Person, "server" | "discordId">) {
  const at = db.prepare<[string, string | null], number>("SELECT at FROM declines WHERE server = ? AND discordId = ?").pluck().get(server, discordId);
  return waitAfterDecline(at, readSettings(db, server).join.waitHours, clock());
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
export function makeLink(parts: Parts, { guild, server, discordId, discordName, player, language = "en" }: LinkWish): MadeLink {
  const { db, config, clock, sessions } = parts;
  const name = plain(discordName, BOT_LIMITS.userName);
  if (!canBeSeen(name)) throw new Refusal("invalid");
  return sessions.change(() => {
    const problem = problemOf(db, server, guild) ?? (config.publicUrl === null ? "noPublicUrl" : null);
    const refusal = problem ? new Refusal(problem) : personProblem(parts, { server, discordId, discordName: name });
    if (refusal) throw refusal;
    const [token, now] = [newToken(), clock()];
    db.prepare("DELETE FROM joinLinks WHERE server = ? AND discordId = ?").run(server, discordId);
    db.prepare("INSERT INTO joinLinks (tokenHash, server, guild, discordId, discordName, player, language, createdAt, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(hashOf(token), server, guild, discordId, name, isPlayerName(player) ? player : null, language, now, now + LINK_LASTS);
    return { address: `${config.publicUrl}/join/${token}`, server: serverNow(parts, server).name, until: now + LINK_LASTS };
  });
}

/** Inside the change that took /whitelist away from a server or moved it to another Discord server. */
export const endDiscordLinks = (db: Db, server: string) => void db.prepare("DELETE FROM joinLinks WHERE server = ? AND discordId IS NOT NULL").run(server);

/** Made later than now: the clock was set back, and nobody can tell how old it is. One without an end never is. */
const OVER = `(until IS NOT NULL AND (until <= @now OR createdAt > @now + ${MINUTE}))`;
/** A request or its answer: 30 days old, or from a time when the clock was ahead. */
const OLD = "(at <= @since OR at > @ahead)";

/** So often what is over is deleted: it holds who asked. The pages hear it. */
export const CLEAR = MINUTE;
function clearOld(parts: Parts) {
  const { db, clock, sessions, live } = parts;
  clearMessages(parts);
  const now = clock();
  const times = { now, since: now - REQUEST_LASTS, ahead: now + MINUTE };
  const longest = { ...times, since: now - MAX_WAIT_HOURS * HOUR };
  if (db.prepare("SELECT 1 FROM declines WHERE at <= @since OR at > @ahead").get(longest)) {
    sessions.change(() => {
      db.prepare("DELETE FROM declines WHERE at <= @since").run(longest);
      // The clock was set back: their wait starts now.
      db.prepare("UPDATE declines SET at = @now WHERE at > @ahead").run(longest);
    });
  }
  if (!db.prepare(`SELECT 1 FROM joinLinks WHERE ${OVER} UNION ALL SELECT 1 FROM joinRequests WHERE ${OLD} UNION ALL SELECT 1 FROM joinAnswers WHERE ${OLD}`).get(times)) return;
  sessions.change(() => {
    const servers = db.prepare<[object], string>(`SELECT server FROM joinLinks WHERE maker IS NOT NULL AND ${OVER} UNION SELECT server FROM joinRequests WHERE ${OLD}`).pluck().all(times);
    db.prepare(`DELETE FROM joinLinks WHERE ${OVER}`).run({ now });
    for (const table of ["joinRequests", "joinAnswers"]) {
      db.prepare(`DELETE FROM ${table} WHERE at <= @since`).run(times);
      // The clock was set back: its 30 days start now.
      db.prepare(`UPDATE ${table} SET at = @now WHERE at > @ahead`).run(times);
    }
    for (const server of servers) live.send({ type: "server", server: serverNow(parts, server) });
  });
}

/** id and note are those of a link of the team and null for one from Discord, guild the other way round. direct: it lets in at once. */
export type OpenLink = Person & { guild: string | null; player: string | null; language: Language; until: number | null; id: string | null; note: JoinNote | null; direct: boolean };

/** A link as it is now, or why it does not work. */
export function openLink(parts: Parts, token: string): OpenLink | "expired" | "used" {
  const { db, clock } = parts;
  const link = db.prepare<[object], Omit<OpenLink, "direct"> & { direct: number; used: number; uses: number | null }>(`SELECT server, guild, discordId, discordName, player, language, until, used, uses, id, note, direct FROM joinLinks WHERE tokenHash = @hash AND NOT ${OVER}`).get({ hash: hashOf(token), now: clock() });
  // Unknown, ended, over and switched off are the same answer.
  if (!link) return "expired";
  const byTeam = link.id !== null;
  if (byTeam ? !readSettings(db, link.server).join.links : problemOf(db, link.server, link.guild)) return "expired";
  if (link.used >= (byTeam ? (link.uses ?? Infinity) : 1)) return "used";
  // Made before they were declined.
  return declinedFor(parts, link) > 0 ? "expired" : { ...link, direct: link.direct === 1 };
}

/** Inside a change: its request went through, and until its time is over it says so. */
export const useUp = (db: Db, token: string) => void db.prepare("UPDATE joinLinks SET used = used + 1 WHERE tokenHash = ?").run(hashOf(token));
/** Inside a change. A used one keeps saying so. */
export const endLink = (db: Db, token: string) => void db.prepare("DELETE FROM joinLinks WHERE tokenHash = ? AND used = 0").run(hashOf(token));

/** What the page of a link shows, read again each time. Looking uses nothing up. */
function inviteOf(parts: Parts, token: string): Invite {
  const { db, clock } = parts;
  const now = clock();
  const link = openLink(parts, token);
  if (typeof link === "string") return { status: link };
  const { name, accent, icon } = serverNow(parts, link.server);
  const { look, note, texts } = readSettings(db, link.server).join;
  const expiresIn = link.id === null ? Math.min(link.until! - now, LINK_LASTS) : null;
  return { status: "open", server: name, accent, icon, discord: link.discordName, player: link.player, direct: link.direct, expiresIn, page: { look: publicLook(look), note: link.note ?? note, texts } };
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

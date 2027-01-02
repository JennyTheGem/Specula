import type { FastifyInstance } from "fastify";
import { tidyNote, type JoinAnswer } from "../../shared/joinPage.ts";
import { REQUEST_LASTS, type FormAnswer } from "../../shared/joinRequests.ts";
import { publicLook } from "../../shared/pageLook.ts";
import type { Language } from "../../shared/pageTexts.ts";
import { isPlayerName } from "../../shared/playerName.ts";
import { placesOf } from "./auth/limits.ts";
import { forgetBanned, forgetDeclined, keepAccepted } from "./bot/messages.ts";
import { object } from "./bot/state.ts";
import type { Db } from "./db.ts";
import { newToken } from "./http/cookies.ts";
import { Refusal } from "./http/errors.ts";
import { letIn } from "./joinDirect.ts";
import { askProblem, endLink, hashOf, isFull, nameProblem, openLink, personKey, useUp, type OpenLink } from "./joinLinks.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";
import { serverNow, whitelistOf } from "./servers.ts";
import { readSettings } from "./settings.ts";

export type Form = { name: string; note: string };
/** Who came by a link of the team gets the token of the page that tells them more. */
export type Sent = FormAnswer | { answer: string };
/** The longest note fits, also with every letter escaped. */
const FORM = { bodyLimit: 4096, schema: { body: object({ name: { type: "string" }, note: { type: "string" } }) } };

/** Everything that is asked before the name, as it is now. Else the answer, which uses nothing up and tells nothing about the name. */
export function read(parts: Parts, token: string, { name, note }: Form): (OpenLink & { written: string | null }) | FormAnswer {
  const link = openLink(parts, token);
  if (typeof link === "string") return link;
  if (!isPlayerName(name)) throw new Refusal("invalid");
  const needs = link.note ?? readSettings(parts.db, link.server).join.note;
  const written = needs === "off" ? "" : tidyNote(note);
  if (needs === "required" && !written) return "note";
  return !link.direct && isFull(parts.db, link) ? "later" : { ...link, written: written || null };
}

/** After the lookup, which can take seconds: everything is read again in the same change that keeps the request. */
const keep = (parts: Parts, token: string, { name, uuid }: Player, note: string) =>
  parts.sessions.change((): Sent => {
    const { db, clock, live } = parts;
    const link = read(parts, token, { name, note });
    if (typeof link === "string") return link;
    const { server, discordId, discordName, language } = link;
    const problem = askProblem(parts, link, { name, uuid });
    if (problem) return problem;
    db.prepare("DELETE FROM joinRequests WHERE server = ? AND discordId = ?").run(server, discordId);
    const request = db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, language, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(server, uuid, name, discordId, discordName, language, link.written, clock()).lastInsertRowid;
    if (discordId !== null) forgetDeclined(db, server, discordId);
    useUp(db, token);
    live.send({ type: "server", server: serverNow(parts, server) });
    if (link.id === null) return "sent";
    const answer = newToken();
    db.prepare("INSERT INTO joinAnswers (tokenHash, server, request, uuid, name, at) VALUES (?, ?, ?, ?, ?, ?)").run(hashOf(answer), server, request, uuid, name, clock());
    return { answer };
  });

/** Counts a name for a link of the team and for the address it comes from, and returns what takes that back. Null when one of them has none left, then it counts for neither. */
function countName({ linkNames, addressNames }: Parts, link: string, address: string) {
  const place = placesOf(address).one;
  if (linkNames.waitOf(link) > 0 || addressNames.waitOf(place) > 0) return null;
  const counted = [linkNames.use(link), addressNames.use(place)];
  return () => counted.forEach((giveBack) => giveBack?.());
}

async function send(parts: Parts, token: string, form: Form, address: string, warn: (error: unknown) => void): Promise<Sent> {
  const { db, names, mojang, sessions, steady } = parts;
  const came = steady();
  const link = read(parts, token, form);
  if (typeof link === "string") return link;
  const person = personKey(link);
  const byTeam = link.id !== null;
  const giveBack = byTeam ? countName(parts, link.id!, address) : names.use(person);
  // A link of the team is for others too, so it stays.
  if (!giveBack) return byTeam ? "later" : "expired";
  // After the last name the link of a person is over, also once an older name does not count any more.
  const endAfterLast = () => void (!byTeam && names.waitOf(person) > 0 && sessions.change(() => endLink(db, token)));
  try {
    const answer = link.direct ? await letIn(parts, token, link.server, form, came, warn) : askProblem(parts, link, form) ?? keep(parts, token, await mojang.playerCalled(form.name), form.note);
    if ((answer === "later" && !link.direct) || answer === "note") giveBack();
    if (answer !== "sent") endAfterLast();
    return answer;
  } catch (error) {
    const code = error instanceof Refusal ? error.code : null;
    if (code !== "noSuchPlayer") giveBack();
    endAfterLast();
    if (code === "wait" || code === "mojangDown") return "later";
    throw error;
  }
}

/** Takes an open request off the list, for an answer. Runs inside the caller's `sessions.change`, and the caller sends the live event and calls setAnswer. */
export const takeRequest = (db: Db, server: string, id: string) =>
  (db.prepare("DELETE FROM joinRequests WHERE server = ? AND CAST(id AS TEXT) = ? RETURNING uuid, name, discordId").get(server, id) ?? null) as { uuid: string; name: string; discordId: string | null } | null;

/** An open request with who is behind it, null when it was answered or never was there. */
export const openRequest = (db: Db, server: string, id: string) =>
  db.prepare<[string, string], { uuid: string; name: string; discordId: string | null; discordName: string | null; language: Language }>("SELECT uuid, name, discordId, discordName, language FROM joinRequests WHERE server = ? AND CAST(id AS TEXT) = ?").get(server, id) ?? null;

/** Inside the change that takes a request off the list: what its answer page says from now on. The first answer stays. One from Discord has no page, then it does nothing. */
export const setAnswer = (db: Db, id: string, accepted: boolean) => void db.prepare("UPDATE joinAnswers SET accepted = ? WHERE CAST(request AS TEXT) = ? AND accepted IS NULL").run(Number(accepted), id);

/** These players are on the whitelist or banned now, so nobody asks for them any more, and the answer page of each says so. For the whitelist the bot tells those in Discord, for a ban it tells nobody, also not what still waits. people is only there for a ban: who in Discord may not ask at all. Inside the change that did it, and the caller sends the live event. True when one was open. */
export function closeRequests(db: Db, server: string, uuids: string[], at: number, people: string[] | null = null) {
  if (people === null) keepAccepted(db, server, uuids, at);
  else forgetBanned(db, server);
  const closed = db
    .prepare<[string, string, string], number>("DELETE FROM joinRequests WHERE server = ? AND (uuid IN (SELECT value FROM json_each(?)) OR discordId IN (SELECT value FROM json_each(?))) RETURNING id")
    .pluck()
    .all(server, JSON.stringify(uuids), JSON.stringify(people ?? []));
  for (const id of closed) setAnswer(db, String(id), people === null);
  return closed.length > 0;
}

/** What became of a request from a link of the team. Null for everything that is unknown, too old or no longer true. */
function answerOf(parts: Parts, token: string): JoinAnswer | null {
  const { db, clock } = parts;
  const asked = db
    .prepare<[Buffer, number], { server: string; uuid: string; name: string; accepted: number | null; open: number }>("SELECT server, uuid, name, accepted, request IN (SELECT id FROM joinRequests) AS open FROM joinAnswers WHERE tokenHash = ? AND at > ?")
    .get(hashOf(token), clock() - REQUEST_LASTS);
  if (!asked || (asked.accepted === null && !asked.open)) return null;
  const { server, uuid, name: player, accepted } = asked;
  if (accepted) {
    // On the list they can have another name by now.
    const on = whitelistOf(db, server).find((one) => one.uuid === uuid);
    if (!on || nameProblem(parts, { server }, on) === "refused") return null;
  }
  const { name, accent, icon, address, maintenance } = serverNow(parts, server);
  const { look, texts } = readSettings(db, server).join;
  const all = { server: name, accent, icon, look: publicLook(look), player };
  if (accepted) return { status: "accepted", ...all, address, maintenance: maintenance !== null };
  return accepted === null ? { status: "waiting", ...all, sent: { en: texts.en.sent, de: texts.de.sent } } : { status: "declined", ...all };
}

/** The sign-up form of a link and the page after it, for strangers. */
export function joinRequests(app: FastifyInstance, parts: Parts) {
  app.post<{ Params: { token: string }; Body: Form }>("/api/join/:token", { config: { access: "public" }, ...FORM }, async (request, reply) => {
    const { params, body, address } = request;
    // Fastify would send the word alone as plain text.
    return reply.type("application/json; charset=utf-8").send(JSON.stringify(await send(parts, params.token, body, address, (err) => request.log.error({ err, req: request }))));
  });

  // Fastify would send nothing at all for null.
  app.get<{ Params: { token: string } }>("/api/join/answer/:token", { config: { access: "public" } }, async ({ params }, reply) => reply.type("application/json; charset=utf-8").send(JSON.stringify(answerOf(parts, params.token))));
}

import type { FastifyInstance } from "fastify";
import { tidyNote } from "../../shared/joinPage.ts";
import type { FormAnswer } from "../../shared/joinRequests.ts";
import { isPlayerName } from "../../shared/playerName.ts";
import { object } from "./bot/state.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import { askProblem, endLink, isFull, openLink, personKey, useUp, type OpenLink } from "./joinLinks.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";
import { serverNow } from "./servers.ts";
import { readSettings } from "./settings.ts";

type Form = { name: string; note: string };
/** The longest note fits, also with every letter escaped. */
const FORM = { bodyLimit: 4096, schema: { body: object({ name: { type: "string" }, note: { type: "string" } }) } };

/** Everything that is asked before the name, as it is now. Else the answer, which uses nothing up and tells nothing about the name. */
function read(parts: Parts, token: string, { name, note }: Form): (OpenLink & { note: string | null }) | FormAnswer {
  const link = openLink(parts, token);
  if (typeof link === "string") return link;
  if (!isPlayerName(name)) throw new Refusal("invalid");
  const needs = readSettings(parts.db, link.server).join.note;
  const written = needs === "off" ? "" : tidyNote(note);
  if (needs === "required" && !written) return "note";
  return isFull(parts.db, link) ? "later" : { ...link, note: written || null };
}

/** After the lookup, which can take seconds: everything is read again in the same change that keeps the request. */
const keep = (parts: Parts, token: string, { name, uuid }: Player, note: string) =>
  parts.sessions.change((): FormAnswer => {
    const { db, config, clock, live } = parts;
    const link = read(parts, token, { name, note });
    if (typeof link === "string") return link;
    const { server, discordId, discordName } = link;
    const problem = askProblem(parts, link, { name, uuid });
    if (problem) return problem;
    db.prepare("DELETE FROM joinRequests WHERE server = ? AND discordId = ?").run(server, discordId);
    db.prepare("INSERT INTO joinRequests (server, uuid, name, discordId, discordName, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(server, uuid, name, discordId, discordName, link.note, clock());
    useUp(db, token);
    live.send({ type: "server", server: serverNow(db, config, server) });
    return "sent";
  });

async function send(parts: Parts, token: string, form: Form): Promise<FormAnswer> {
  const { db, names, mojang, sessions } = parts;
  const link = read(parts, token, form);
  if (typeof link === "string") return link;
  const person = personKey(link);
  const giveBack = names.use(person);
  if (!giveBack) return "expired";
  // After the last name the link is over, also once an older name does not count any more.
  const endAfterLast = () => void (names.waitOf(person) > 0 && sessions.change(() => endLink(db, token)));
  try {
    const answer = askProblem(parts, link, form) ?? keep(parts, token, await mojang.playerCalled(form.name), form.note);
    if (answer === "later" || answer === "note") giveBack();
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

/** Takes an open request off the list, for an answer. Runs inside the caller's `sessions.change`, and the caller sends the live event. */
export const takeRequest = (db: Db, server: string, id: string) =>
  (db.prepare("DELETE FROM joinRequests WHERE server = ? AND CAST(id AS TEXT) = ? RETURNING uuid, name, discordId").get(server, id) ?? null) as { uuid: string; name: string; discordId: string | null } | null;

/** An open request with who is behind it, null when it was answered or never was there. */
export const openRequest = (db: Db, server: string, id: string) =>
  db.prepare<[string, string], { uuid: string; name: string; discordId: string | null; discordName: string | null }>("SELECT uuid, name, discordId, discordName FROM joinRequests WHERE server = ? AND CAST(id AS TEXT) = ?").get(server, id) ?? null;

/** These players are on the whitelist now, so nobody asks for them any more. Inside the change that put them there, and the caller sends the live event. True when one was open. */
export const closeRequests = (db: Db, server: string, uuids: string[]) =>
  db.prepare("DELETE FROM joinRequests WHERE server = ? AND uuid IN (SELECT value FROM json_each(?))").run(server, JSON.stringify(uuids)).changes > 0;

/** The sign-up form of a link, for strangers. */
export function joinRequests(app: FastifyInstance, parts: Parts) {
  app.post<{ Params: { token: string }; Body: Form }>("/api/join/:token", { config: { access: "public" }, ...FORM }, async ({ params, body }, reply) =>
    // Fastify would send the word alone as plain text.
    reply.type("application/json; charset=utf-8").send(JSON.stringify(await send(parts, params.token, body))),
  );
}

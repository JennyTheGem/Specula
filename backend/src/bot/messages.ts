import type { PlayerMessage } from "../../../shared/bot.ts";
import type { Language } from "../../../shared/pageTexts.ts";
import { isServerName } from "../../../shared/playerName.ts";
import type { Db } from "../db.ts";
import { askProblem } from "../joinLinks.ts";
import { planOf, whoMayJoin } from "../maintenance.ts";
import type { Player } from "../mojang.ts";
import type { Parts } from "../parts.ts";
import { readSettings } from "../settings.ts";
import { object } from "./state.ts";

const MINUTE = 60_000;
/** After that it is no news any more. */
export const MESSAGE_LASTS = 24 * 60 * MINUTE;
/** So many the bot gets at once. It passes over those that do not go out right now, so a few of them never fill the line. */
export const A_FEW = 100;

/** What the bot says once one went out or never can. */
export const TOLD = { bodyLimit: 1024, schema: { body: object({ id: { type: "integer", minimum: 1 } }) } };

/** Whether players of this server hear from the bot: only while they can ask there with /whitelist. */
function hears(db: Db, server: string) {
  const { guild, whitelist } = readSettings(db, server).discord;
  return guild !== null && whitelist;
}

/** These players are on the whitelist now: everyone in Discord who asked for them hears it, also who was declined and did not hear that yet. Inside the change that put them there, before their requests go. */
export function keepAccepted(db: Db, server: string, uuids: string[], at: number) {
  if (!hears(db, server)) return;
  // A new row each time: what the bot says of the old one must not delete it.
  db.prepare(`INSERT OR REPLACE INTO playerMessages (server, discordId, uuid, name, accepted, language, at)
    SELECT server, discordId, uuid, name, 1, language, @at FROM (
      SELECT server, discordId, uuid, name, language FROM playerMessages WHERE accepted = 0
      UNION ALL SELECT server, discordId, uuid, name, language FROM joinRequests WHERE discordId IS NOT NULL
    ) WHERE server = @server AND uuid IN (SELECT value FROM json_each(@uuids))`).run({ server, at, uuids: JSON.stringify(uuids) });
}

/** Inside the change that declined them. */
export function keepDeclined(db: Db, server: string, { uuid, name, discordId, language }: { uuid: string; name: string; discordId: string; language: Language }, at: number) {
  if (!hears(db, server)) return;
  const wait = readSettings(db, server).join.waitHours * 60 * MINUTE;
  db.prepare("INSERT OR REPLACE INTO playerMessages (server, discordId, uuid, name, accepted, language, askAgain, at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)").run(server, discordId, uuid, name, language, wait > 0 ? at + wait : null, at);
}

/** Inside a change: they asked again, so that they were declined before is old. */
export const forgetDeclined = (db: Db, server: string, discordId: string) => void db.prepare("DELETE FROM playerMessages WHERE server = ? AND discordId = ? AND accepted = 0").run(server, discordId);
/** Inside the change that took /whitelist away from a server or moved it to another Discord server. */
export const forgetMessages = (db: Db, server: string) => void db.prepare("DELETE FROM playerMessages WHERE server = ?").run(server);
/** Neither this player nor this person may ask there. They hear nothing, not even that they could ask again. */
const isBanned = (db: Db, row: { server: string; uuid: string; name: string; discordId: string }) => askProblem({ db }, row, row) === "refused";
/** Inside the change that banned someone there. What goes here is never sent, also not after the ban. */
export function forgetBanned(db: Db, server: string) {
  const rows = db.prepare<[string], Parameters<typeof isBanned>[1] & { id: number }>("SELECT id, server, uuid, name, discordId FROM playerMessages WHERE server = ?").all(server);
  for (const row of rows) if (isBanned(db, row)) db.prepare("DELETE FROM playerMessages WHERE id = ?").run(row.id);
}

type Row = Parameters<typeof isBanned>[1] & Pick<PlayerMessage, "id" | "language" | "askAgain"> & { serverName: string; accepted: number; listed: string };

/** What is still to be said and true right now, the oldest first. Someone who was accepted and taken off again hears nothing, and nobody while they are banned. */
export function messagesNow(db: Db, now: number): PlayerMessage[] {
  const rows = db.prepare<[object], Row>(`SELECT playerMessages.id, playerMessages.server, playerMessages.uuid, playerMessages.name, discordId, servers.name AS serverName, whitelist.name AS listed, accepted, language, askAgain
    FROM playerMessages JOIN servers ON servers.id = playerMessages.server LEFT JOIN whitelist ON whitelist.server = playerMessages.server AND whitelist.uuid = playerMessages.uuid
    WHERE at > @since AND at <= @ahead AND accepted = (whitelist.uuid IS NOT NULL) ORDER BY playerMessages.id LIMIT ${A_FEW}`).all({ since: now - MESSAGE_LASTS, ahead: now + MINUTE });
  // For each server once: it reads four lists.
  const rules = new Map<string, ReturnType<typeof whoMayJoin>>();
  const may = (server: string, player: Player) => {
    if (!rules.has(server)) rules.set(server, planOf(db, server).since === null ? () => true : whoMayJoin(db, server));
    return rules.get(server)!(player);
  };
  return rows
    .filter((row) => !isBanned(db, row))
    .map(({ id, server, uuid, discordId, serverName, name, listed, accepted, language, askAgain }) => ({ id, discordId, server: serverName, player: accepted && isServerName(listed) ? listed : name, accepted: accepted === 1, language, askAgain, maintenance: accepted === 1 && !may(server, { uuid, name }) }));
}

/** Made later than now: the clock was set back, and nobody can tell how old it is. */
const OVER = "at <= @since OR at > @ahead";
export function clearMessages({ db, clock, sessions }: Parts) {
  const times = { since: clock() - MESSAGE_LASTS, ahead: clock() + MINUTE };
  if (db.prepare(`SELECT 1 FROM playerMessages WHERE ${OVER}`).get(times)) sessions.change(() => db.prepare(`DELETE FROM playerMessages WHERE ${OVER}`).run(times));
}

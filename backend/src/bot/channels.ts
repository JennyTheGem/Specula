import { BOT_LIMITS, OWN_KINDS, samePlace, type BotGuild, type OwnPlace, type OwnReport, type Wanted } from "../../../shared/bot.ts";
import type { Db } from "../db.ts";
import { Refusal } from "../http/errors.ts";
import { shownState } from "../servers.ts";
import { readSettings } from "../settings.ts";
import { ID } from "./state.ts";

const place = {
  type: ["object", "null"],
  additionalProperties: false,
  required: ["guild", "server", "kind"],
  properties: { guild: ID, server: { type: ["string", "null"] }, kind: { enum: OWN_KINDS } },
};
/** An OwnReport. */
export const OWN_REPORT = {
  bodyLimit: BOT_LIMITS.own,
  schema: { body: { type: "object", additionalProperties: false, required: ["tokenSetAt", "id", "place"], properties: { tokenSetAt: { type: "integer" }, id: ID, place } } },
};

/** What is known of the bot: its application, and its Discord servers as JSON. */
type Known = { applicationId: string | null; guilds: string } | undefined;
type Row = OwnPlace & { id: string };

/** The channels the bot makes itself, and which of them it needs now. */
export function createChannels(db: Db) {
  const servers = db.prepare<[], { id: string; name: string }>("SELECT id, name FROM servers WHERE removedAt IS NULL ORDER BY createdAt, rowid");
  const stored = db.prepare<[string | null], Row>("SELECT guild, server, kind, id FROM botChannels WHERE application = ? ORDER BY rowid");
  const byId = db.prepare<[string], Row & { application: string }>("SELECT * FROM botChannels WHERE id = ?");
  const put = db.prepare("INSERT INTO botChannels (application, guild, server, kind, id) VALUES (?, ?, ?, ?, ?) ON CONFLICT (application, guild, kind, coalesce(server, '')) DO UPDATE SET id = excluded.id");

  // The list can be long and is asked for at every look, so it is read only when it is another one.
  let last = { text: "", guilds: new Set<string>(), channels: new Set<string>() };
  const listOf = (text = "[]") => {
    if (text !== last.text) {
      const guilds: BotGuild[] = JSON.parse(text);
      last = { text, guilds: new Set(guilds.map(({ id }) => id)), channels: new Set(guilds.flatMap(({ channels }) => channels.map(({ id }) => id))) };
    }
    return last;
  };
  /** What the bot was asked for and did not tell of since. Also what is stored: it makes that again when somebody deleted it. */
  const asked = new Set<string>();
  const nameOf = (application: string | null, { guild, server, kind }: OwnPlace) => JSON.stringify([application, guild, server, kind]);
  const settings = () => servers.all().map((server) => ({ ...server, ...readSettings(db, server.id).discord }));

  function wanted(bot: Known): Pick<Wanted, "channels" | "remove" | "own" | "states"> {
    const { guilds } = listOf(bot?.guilds);
    const rows = stored.all(bot?.applicationId ?? null);
    const needed = settings().flatMap(({ id: server, name, guild, channel, events, status }) => {
      if (guild === null || !guilds.has(guild)) return [];
      const posts = channel === null && Object.values(events).some(Boolean);
      return [...(posts ? [{ guild, server, kind: "log" as const, name }] : []), ...(status ? [{ guild, server, kind: "status" as const, name }] : [])];
    });
    const categories = [...new Set(needed.map(({ guild }) => guild))].map((guild) => ({ guild, server: null, kind: "category" as const, name: null }));
    const channels = [...categories, ...needed].map((one) => ({ ...one, id: rows.find((row) => samePlace(row, one))?.id ?? null }));
    for (const one of channels) asked.add(nameOf(bot!.applicationId, one));
    return {
      channels,
      // Where the bot is not any more it can delete nothing.
      remove: rows.filter((row) => row.kind === "status" && guilds.has(row.guild) && !channels.some(({ id }) => id === row.id)).map(({ guild, id }) => ({ guild, id })),
      own: rows.map(({ id }) => id),
      states: needed.filter(({ kind }) => kind === "status").map(({ server }) => shownState(db, server)),
    };
  }

  return {
    wanted,
    /** The ids of all it made. */
    own: (applicationId: string | null) => new Set(stored.all(applicationId).map(({ id }) => id)),
    /** Stores a channel the bot made, or forgets one it deleted. Only inside a change. The same again changes nothing. */
    keep(bot: NonNullable<Known>, { id, place }: Omit<OwnReport, "tokenSetAt">) {
      const now = wanted(bot);
      const row = byId.get(id);
      if (!place) {
        if (!row) return;
        if (!now.remove.some((one) => one.id === id)) throw new Refusal("invalid");
        db.prepare("DELETE FROM botChannels WHERE id = ?").run(id);
        return;
      }
      if (row) {
        if (row.application === bot.applicationId && samePlace(row, place)) return;
        throw new Refusal("invalid");
      }
      // It can be unwanted since the bot began to make it. Then it is stored too, or it could never go.
      if (!now.channels.some((one) => samePlace(one, place)) && !asked.has(nameOf(bot.applicationId, place))) throw new Refusal("invalid");
      // One of somebody else: an admin picked it, or the bot itself told of it. Only its own text channel can be told before it is stored.
      if (settings().some(({ channel }) => channel === id) || (place.kind !== "log" && listOf(bot.guilds).channels.has(id))) throw new Refusal("invalid");
      put.run(bot.applicationId, place.guild, place.server, place.kind, id);
      asked.delete(nameOf(bot.applicationId, place));
    },
  };
}

import { BOT_LIMITS, type BotGuild, type BotReport } from "../../../shared/bot.ts";
import { plain } from "../../../shared/text.ts";
import { Refusal } from "../http/errors.ts";

export const ID = { type: "string", pattern: "^\\d{17,20}$" };
const NAME = { type: "string" };
const YES_NO = { type: "boolean" };
/** Exactly these fields, and all of them but the optional ones. */
export const object = (properties: Record<string, object>, optional: Record<string, object> = {}) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties: { ...properties, ...optional } });
const list = (maxItems: number, properties: Record<string, object>) => ({ type: "array", maxItems, items: object(properties) });

const tokenSetAt = { type: "integer" };
const GUILDS = list(BOT_LIMITS.guilds, {
  id: ID,
  name: NAME,
  mayBan: YES_NO,
  mayGiveRoles: YES_NO,
  channels: list(BOT_LIMITS.channels, { id: ID, name: NAME, category: { type: ["string", "null"] }, open: YES_NO }),
  roles: list(BOT_LIMITS.roles, { id: ID, name: NAME, canGive: YES_NO, power: YES_NO }),
});

/** A BotReport. */
export const REPORT = {
  bodyLimit: BOT_LIMITS.report,
  schema: {
    body: {
      anyOf: [
        object({ tokenSetAt, state: { enum: ["starting", "refused"] } }),
        object({ tokenSetAt, state: { const: "online" }, name: NAME, applicationId: ID, guilds: GUILDS, away: { type: "array", maxItems: BOT_LIMITS.guilds, items: ID } }, { isPublic: { type: ["boolean", "null"] } }),
      ],
    },
  },
};

const once = (all: { id: string }[]) => new Set(all.map(({ id }) => id)).size === all.length;
const nameOf = (name: string) => plain(name, BOT_LIMITS.name);

/** As it is kept: names in one line and no longer than Discord has them, and those with an outage as saved has them. Refuses an id that is there twice. */
export function readGuilds({ guilds, away }: Extract<BotReport, { state: "online" }>, saved: () => BotGuild[]): BotGuild[] {
  // No more of them than one report can bring, or they add up.
  let room = BOT_LIMITS.report;
  const kept = away.length === 0 ? [] : saved().filter((guild) => away.includes(guild.id) && (room -= Buffer.byteLength(JSON.stringify(guild))) >= 0);
  const all = [...guilds, ...kept].slice(0, BOT_LIMITS.guilds);
  if (![all, all.flatMap(({ channels }) => channels), all.flatMap(({ roles }) => roles)].every(once)) throw new Refusal("invalid");
  return all.map((guild) => ({
    ...guild,
    name: nameOf(guild.name),
    channels: guild.channels.map((channel) => ({ ...channel, name: nameOf(channel.name), category: channel.category === null ? null : nameOf(channel.category) })),
    roles: guild.roles.map((role) => ({ ...role, name: nameOf(role.name) })),
  }));
}

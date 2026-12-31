import { BOT_LIMITS, type BotGuild, type BotReport } from "../../../shared/bot.ts";
import { plain } from "../../../shared/text.ts";
import { Refusal } from "../http/errors.ts";

const ID = { type: "string", pattern: "^\\d{17,20}$" };
const NAME = { type: "string" };
const YES_NO = { type: "boolean" };
const object = (properties: Record<string, object>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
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
        object({ tokenSetAt, state: { const: "online" }, name: NAME, applicationId: ID, guilds: GUILDS }),
      ],
    },
  },
};

const once = (all: { id: string }[]) => new Set(all.map(({ id }) => id)).size === all.length;
const nameOf = (name: string) => plain(name, BOT_LIMITS.name);

/** As it is kept: names in one line and no longer than Discord has them. Refuses an id that is there twice. */
export function readGuilds({ guilds }: Extract<BotReport, { state: "online" }>): BotGuild[] {
  if (![guilds, guilds.flatMap(({ channels }) => channels), guilds.flatMap(({ roles }) => roles)].every(once)) throw new Refusal("invalid");
  return guilds.map((guild) => ({
    ...guild,
    name: nameOf(guild.name),
    channels: guild.channels.map((channel) => ({ ...channel, name: nameOf(channel.name), category: channel.category === null ? null : nameOf(channel.category) })),
    roles: guild.roles.map((role) => ({ ...role, name: nameOf(role.name) })),
  }));
}

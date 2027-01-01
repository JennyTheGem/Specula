import type { DiscordBot, Guild } from "../../../shared/bot.ts";
import { DEFAULT_SERVER_DISCORD, isIn, type ServerDiscord } from "../../../shared/serverDiscord.ts";
import { lookOf } from "../../../shared/text.ts";

export { BOT_STATES } from "../../../shared/bot.ts";
export type { BotState, Channel, DiscordBot, DiscordRole, Guild } from "../../../shared/bot.ts";
export { BOT_EVENTS, channelIn, checkServerDiscord, DEFAULT_SERVER_DISCORD, isIn, keptIn, roleIn, roleProblem, type BotEvent, type ServerDiscord } from "../../../shared/serverDiscord.ts";
export { isBotToken } from "../../../shared/text.ts";
export { mayBanThere } from "../../../shared/visible.ts";

/** What was saved before a part existed gets its default. */
export const readServerDiscord = (saved: Partial<ServerDiscord> = {}): ServerDiscord => ({ ...DEFAULT_SERVER_DISCORD, ...saved });

/** Whether players of a server have a /whitelist to type. A bot that is only offline comes back, one without a good token does not. */
export const takesRequests = (bot: DiscordBot | null | undefined, { guild, whitelist }: ServerDiscord) => whitelist && bot?.state !== "refused" && isIn(bot, guild);
/** The same for /report. */
export const takesReports = (bot: DiscordBot | null | undefined, wanted: ServerDiscord) => takesRequests(bot, { ...wanted, whitelist: wanted.report });

/** The ids of those whose name is there more than once, compared as people see it. */
export function sameNamed(guilds: Pick<Guild, "id" | "name">[]) {
  const names = guilds.map(({ name }) => lookOf(name));
  return new Set(guilds.filter((_, i) => names.indexOf(names[i]) !== names.lastIndexOf(names[i])).map(({ id }) => id));
}

/** The Discord server where a ban can count too. */
export const bansIn = (bot: DiscordBot | null | undefined, wanted: ServerDiscord) => (takesRequests(bot, { ...wanted, whitelist: wanted.ban }) && bot?.guilds.find(({ id, mayBan }) => id === wanted.guild && mayBan)?.name) || null;

// Manage Channels, View Channels, Send Messages and Connect: what channels.ts of the bot works with. BotPermissions.tsx lists them. Slash commands come with their own scope.
const PERMISSIONS = (1 << 4) | (1 << 10) | (1 << 11) | (1 << 20);
const BAN_MEMBERS = 1 << 2;
const MANAGE_ROLES = 1 << 28;
type ExtraRights = { guild: string; ban: boolean; roles: boolean };
/** Discord's own page that adds the bot to a server. For one that is there already it sets its rights to exactly these, so with extra ones it opens only the server they are for. */
export const inviteUrl = (applicationId: string, extra?: ExtraRights) =>
  `https://discord.com/oauth2/authorize?${new URLSearchParams({
    client_id: applicationId,
    scope: "bot applications.commands",
    permissions: String(PERMISSIONS | (extra?.ban ? BAN_MEMBERS : 0) | (extra?.roles ? MANAGE_ROLES : 0)),
    ...(extra && { guild_id: extra.guild, disable_guild_select: "true" }),
  })}`;
/** What a link for a Discord server the bot is in asks for: what is switched on, and what it holds, or that would be taken away. */
export const extraRights = ({ id, mayBan, mayGiveRoles }: Guild, { ban, giveRole }: ServerDiscord): ExtraRights => ({ guild: id, ban: ban || mayBan, roles: giveRole || mayGiveRoles });

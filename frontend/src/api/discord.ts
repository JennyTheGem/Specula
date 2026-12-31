export { isBotToken } from "../../../shared/text.ts";

/** A Discord server the bot is in, and the ids of the Minecraft servers that belong to it. mayBan and mayGiveRoles: whether it has Discord's right to ban and to manage roles there. */
export type Guild = { id: string; name: string; servers: string[]; mayBan: boolean; mayGiveRoles: boolean; channels: Channel[]; roles: DiscordRole[] };
/** A role in Discord's order, never the everyone role, one of a bot or an integration, or one the bot made itself. canGive: it is below the bot's own. power: it can administrate, manage, kick, ban, time out or the like. */
export type DiscordRole = { id: string; name: string; canGive: boolean; power: boolean };
/** A text channel the bot can see and write in, never one it made itself. category: its heading in Discord. open: everyone in that Discord server can read it. */
export type Channel = { id: string; name: string; category: string | null; open: boolean };
export const BOT_STATES = ["online", "starting", "offline", "refused"] as const;
/** refused: Discord does not accept the token. */
export type BotState = (typeof BOT_STATES)[number];

/** The one bot of the install. Its token is never in here, only since when there is one. */
export type DiscordBot = {
  tokenSetAt: number;
  state: BotState;
  /** Its name and application id in Discord, as last seen. Null until it was online once. */
  name: string | null;
  applicationId: string | null;
  /** As last seen. */
  guilds: Guild[];
};

export const BOT_EVENTS = ["started", "stopped", "crashed", "backup"] as const;
export type BotEvent = (typeof BOT_EVENTS)[number];

/** What the bot does for one Minecraft server. Without a guild nothing. */
export type ServerDiscord = {
  /** The Discord server it belongs to. Several can share one. */
  guild: string | null;
  /** Whether /whitelist works for it. */
  whitelist: boolean;
  /** Whether /report works for it. */
  report: boolean;
  /** Whether the team can ban in the Discord server too. */
  ban: boolean;
  /** Whether players on the whitelist get a role. */
  giveRole: boolean;
  /** Which one, null is a role without rights that the bot makes itself. One it cannot give any more stays saved and nobody gets it. */
  role: string | null;
  /** Where it posts, null is the channel it makes itself. One that is gone stays saved and nothing is posted. */
  channel: string | null;
  /** What it posts a message about. */
  events: Record<BotEvent, boolean>;
  /** A voice channel whose name is the state and the player count. */
  status: boolean;
};

export const DEFAULT_SERVER_DISCORD: ServerDiscord = {
  guild: null,
  whitelist: true,
  report: true,
  // It gives moderators power over the whole Discord server.
  ban: false,
  giveRole: false,
  role: null,
  channel: null,
  events: { started: true, stopped: true, crashed: true, backup: true },
  status: true,
};

/** What was saved before a part existed gets its default. */
export const readServerDiscord = (saved: Partial<ServerDiscord> = {}): ServerDiscord => ({ ...DEFAULT_SERVER_DISCORD, ...saved });

export const isIn = (bot: DiscordBot | null | undefined, guild: string | null) => bot?.guilds.some(({ id }) => id === guild) ?? false;

/** Whether players of a server have a /whitelist to type. A bot that is only offline comes back, one without a good token does not. */
export const takesRequests = (bot: DiscordBot | null | undefined, { guild, whitelist }: ServerDiscord) => whitelist && bot?.state !== "refused" && isIn(bot, guild);
/** The same for /report. */
export const takesReports = (bot: DiscordBot | null | undefined, wanted: ServerDiscord) => takesRequests(bot, { ...wanted, whitelist: wanted.report });

/** The Discord server where a ban can count too. */
export const bansIn = (bot: DiscordBot | null | undefined, wanted: ServerDiscord) => (takesRequests(bot, { ...wanted, whitelist: wanted.ban }) && bot?.guilds.find(({ id, mayBan }) => id === wanted.guild && mayBan)?.name) || null;

/** The picked channel, undefined when it is gone or the bot cannot write there any more. */
export const channelIn = (bot: DiscordBot | null | undefined, { guild, channel }: Pick<ServerDiscord, "guild" | "channel">) => bot?.guilds.find(({ id }) => id === guild)?.channels.find(({ id }) => id === channel);

/** The picked role, undefined when it is gone. */
export const roleIn = (bot: DiscordBot | null | undefined, { guild, role }: Pick<ServerDiscord, "guild" | "role">) => bot?.guilds.find(({ id }) => id === guild)?.roles.find(({ id }) => id === role);

/** Why nobody gets the picked role. Never about the bot's own: it is not in the list, the bot checks it itself. */
export function roleProblem(bot: DiscordBot | null | undefined, wanted: Pick<ServerDiscord, "guild" | "role">) {
  if (wanted.role === null) return null;
  const role = roleIn(bot, wanted);
  if (!role) return "gone";
  if (role.power) return "power";
  return role.canGive ? null : "tooHigh";
}

/** As it would be saved. Throws when something is wrong. A guild the bot has left can stay, a channel or role that is gone too, but never in another guild. */
export function checkServerDiscord(next: ServerDiscord, before: ServerDiscord, bot: DiscordBot | null): ServerDiscord {
  const { guild, whitelist, report, ban, giveRole, events, status } = next;
  const same = next.channel === before.channel;
  const channel = same && guild !== before.guild ? null : next.channel;
  const sameRole = next.role === before.role;
  const role = sameRole && guild !== before.guild ? null : next.role;
  if (guild !== null && guild !== before.guild && !isIn(bot, guild)) throw new Error("The bot is not in this Discord server");
  if (channel !== null && !same && !channelIn(bot, { guild, channel })) throw new Error("The bot cannot write in this channel");
  // One that is too high can be moved in Discord, one with power would hand its rights to every player.
  if (role !== null && !sameRole && ["gone", "power"].includes(roleProblem(bot, { guild, role }) ?? "")) throw new Error("Players cannot get this role");
  if ([whitelist, report, ban, giveRole, status, ...BOT_EVENTS.map((event) => events[event])].some((on) => typeof on !== "boolean")) throw new Error("A switch is on or off");
  return { guild, whitelist, report, ban, giveRole, role, channel, events: Object.fromEntries(BOT_EVENTS.map((event) => [event, events[event]])) as ServerDiscord["events"], status };
}

// Manage Channels and Send Messages. Slash commands come with their own scope.
const PERMISSIONS = (1 << 4) | (1 << 11);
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

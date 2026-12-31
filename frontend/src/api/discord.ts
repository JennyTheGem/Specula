export { isBotToken } from "../../../shared/text.ts";

/** A Discord server the bot is in, and the ids of the Minecraft servers that belong to it. mayBan: whether it has Discord's right to ban there. */
export type Guild = { id: string; name: string; servers: string[]; mayBan: boolean; channels: Channel[] };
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
  channel: null,
  events: { started: true, stopped: true, crashed: true, backup: true },
  status: true,
};

export const isIn = (bot: DiscordBot | null | undefined, guild: string | null) => bot?.guilds.some(({ id }) => id === guild) ?? false;

/** Whether players of a server have a /whitelist to type. A bot that is only offline comes back, one without a good token does not. */
export const takesRequests = (bot: DiscordBot | null | undefined, { guild, whitelist }: ServerDiscord) => whitelist && bot?.state !== "refused" && isIn(bot, guild);
/** The same for /report. */
export const takesReports = (bot: DiscordBot | null | undefined, wanted: ServerDiscord) => takesRequests(bot, { ...wanted, whitelist: wanted.report });

/** The Discord server where a ban can count too. */
export const bansIn = (bot: DiscordBot | null | undefined, wanted: ServerDiscord) => (takesRequests(bot, { ...wanted, whitelist: wanted.ban }) && bot?.guilds.find(({ id, mayBan }) => id === wanted.guild && mayBan)?.name) || null;

/** The picked channel, undefined when it is gone or the bot cannot write there any more. */
export const channelIn = (bot: DiscordBot | null | undefined, { guild, channel }: Pick<ServerDiscord, "guild" | "channel">) => bot?.guilds.find(({ id }) => id === guild)?.channels.find(({ id }) => id === channel);

/** As it would be saved. Throws when something is wrong. A guild the bot has left can stay, a channel that is gone too, but never in another guild. */
export function checkServerDiscord(next: ServerDiscord, before: ServerDiscord, bot: DiscordBot | null): ServerDiscord {
  const { guild, whitelist, report, ban, events, status } = next;
  const same = next.channel === before.channel;
  const channel = same && guild !== before.guild ? null : next.channel;
  if (guild !== null && guild !== before.guild && !isIn(bot, guild)) throw new Error("The bot is not in this Discord server");
  if (channel !== null && !same && !channelIn(bot, { guild, channel })) throw new Error("The bot cannot write in this channel");
  if ([whitelist, report, ban, status, ...BOT_EVENTS.map((event) => events[event])].some((on) => typeof on !== "boolean")) throw new Error("A switch is on or off");
  return { guild, whitelist, report, ban, channel, events: Object.fromEntries(BOT_EVENTS.map((event) => [event, events[event]])) as ServerDiscord["events"], status };
}

// Manage Channels and Send Messages. Slash commands come with their own scope.
const PERMISSIONS = (1 << 4) | (1 << 11);
const BAN_MEMBERS = 1 << 2;
/** Discord's own page that adds the bot to a server. ban: asks for that right too, also for a bot that is there already. */
export const inviteUrl = (applicationId: string, ban = false) => `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: applicationId, scope: "bot applications.commands", permissions: String(ban ? PERMISSIONS | BAN_MEMBERS : PERMISSIONS) })}`;

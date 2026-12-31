// The Discord bot, for the pages, the backend and the bot itself.

/** Everything the bot has to do, always the whole of it: one line of JSON on its stream at the start and whenever something is different. An empty line is only a sign of life. */
export type Wanted = {
  token: string | null;
  /** Another number is another token, also when the text is the same. */
  tokenSetAt: number | null;
};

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

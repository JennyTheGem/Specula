// The Discord bot, for the pages, the backend and the bot itself.

import type { Language } from "./pageTexts.ts";
import type { ServerState } from "./server.ts";

export const OWN_KINDS = ["category", "log", "status"] as const;
/** What the bot makes itself: one category in each Discord server, and in it for each Minecraft server a channel for messages and a voice channel whose name is its state. server is null for the category. */
export type OwnPlace = { guild: string; server: string | null; kind: (typeof OWN_KINDS)[number] };
export const samePlace = (a: OwnPlace, b: OwnPlace) => a.guild === b.guild && a.server === b.server && a.kind === b.kind;

/** What the name of a status channel shows, server is the id of its Minecraft server. players: how many play, null while nobody knows. Never who. maintenance: only whether it is on. */
export type ShownState = { server: string; state: ServerState; players: number | null; maxPlayers: number; maintenance: boolean };

/** Everything the bot has to do, always the whole of it: one line of JSON on its stream at the start and whenever something is different. An empty line is only a sign of life. */
export type Wanted = {
  token: string | null;
  /** Another number is another token, also when the text is the same. */
  tokenSetAt: number | null;
  /** What has to be there. name is that of the Minecraft server, id the one that is stored for it. */
  channels: (OwnPlace & { name: string | null; id: string | null })[];
  /** The stored voice channels that have to go, never anything else. */
  remove: { guild: string; id: string }[];
  /** The ids of everything this application ever made. */
  own: string[];
  /** Where players can type /whitelist: each Discord server with the Minecraft servers that take requests there. Empty without a PUBLIC_URL. */
  whitelist: { guild: string; servers: { id: string; name: string }[] }[];
  /** One for each status channel in channels. */
  states: ShownState[];
  /** A few of those that wait, the oldest first. */
  messages: PlayerMessage[];
};
/** What became of a request, for the person in Discord who asked. Each goes out once. server and player are names. askAgain: when someone who was declined may ask again, null for at once. maintenance: they are accepted, and cannot join before it is over. */
export type PlayerMessage = { id: number; discordId: string; server: string; player: string; accepted: boolean; language: Language; askAgain: number | null; maintenance: boolean };
/** One channel the bot has made, or deleted when place is null. */
export type OwnReport = { tokenSetAt: number; id: string; place: OwnPlace | null };

/** Someone typed /whitelist. server is the id of the Minecraft server they ask for, guild where they are. discordName is the user name, not what they call themselves there. player is the Minecraft name they typed after it, it only fills the field of the form. language: that of their Discord, left out it is English. */
export type LinkWish = { guild: string; server: string; discordId: string; discordName: string; player?: string; language?: Language };
/** Only for this person, and the address is in no other answer. server is the name, until is when it ends. */
export type MadeLink = { address: string; server: string; until: number };
/** Why there is no link. notTied: the server does not belong to this Discord server. shutOut: a ban lasts. declined: not long ago. noNamesLeft: too many names this hour. For these two waitFor says in how many ms it goes again. */
export const LINK_REFUSALS = ["notTied", "whitelistOff", "noPublicUrl", "shutOut", "requestsFull", "declined", "noNamesLeft"] as const;
export type LinkRefusal = { error: (typeof LINK_REFUSALS)[number]; waitFor?: number };

/** A Discord server the bot is in, and the ids of the Minecraft servers that belong to it. mayBan and mayGiveRoles: whether it has Discord's right to ban and to manage roles there. */
export type Guild = { id: string; name: string; servers: string[]; mayBan: boolean; mayGiveRoles: boolean; channels: Channel[]; roles: DiscordRole[] };
/** A role in Discord's order, never the everyone role, one of a bot or an integration, or one the bot made itself. canGive: it is below the bot's own. power: it can administrate, manage, kick, ban, time out or the like. */
export type DiscordRole = { id: string; name: string; canGive: boolean; power: boolean };
/** A text channel the bot can see and write in, never one it made itself. category: its heading in Discord. open: everyone in that Discord server can read it. */
export type Channel = { id: string; name: string; category: string | null; open: boolean };
/** What the bot tells of one: it knows no Minecraft servers. */
export type BotGuild = Omit<Guild, "servers">;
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
  /** Whether everyone can add it to their own Discord server, as last seen. Null while Discord did not say, and for whoever is no overall admin. */
  isPublic: boolean | null;
  /** Whether this Specula has a PUBLIC_URL, without one there is no /whitelist. */
  hasAddress: boolean;
  /** As last seen. */
  guilds: Guild[];
};

/** What the bot tells the backend, always the whole of it: right after its stream has opened, and when something is different. tokenSetAt is the one that came with the token it speaks for. away: ids of Discord servers with an outage that the bot is in and knows nothing of, so what was last seen of them stays. isPublic: null or left out when Discord did not say, then that stays too. */
export type BotReport = { tokenSetAt: number } & ({ state: "starting" | "refused" } | { state: "online"; name: string; applicationId: string; isPublic?: boolean | null; guilds: BotGuild[]; away: string[] });

/** How many Discord servers, and channels and roles in each. The names as long as Discord lets them be, userName is that of the bot. own: bytes of one OwnReport, link of one LinkWish. report: bytes of one BotReport, full lists fit with names of 20 letters. A larger one is refused, so the bot leaves something out. */
export const BOT_LIMITS = { guilds: 50, channels: 500, roles: 250, name: 100, userName: 32, own: 1024, link: 1024, report: 4 * 1024 * 1024 };

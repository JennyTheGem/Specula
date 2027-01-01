// What the bot does for one Minecraft server: a section of its settings, for the pages and the backend.
import type { BotGuild } from "./bot.ts";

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

/** What the bot sees. Null without a token, undefined until a page knows it. */
type Seen = { guilds: BotGuild[] } | null | undefined;

export const isIn = (bot: Seen, guild: string | null) => bot?.guilds.some(({ id }) => id === guild) ?? false;

/** The picked channel, undefined when it is gone or the bot cannot write there any more. */
export const channelIn = (bot: Seen, { guild, channel }: Pick<ServerDiscord, "guild" | "channel">) => bot?.guilds.find(({ id }) => id === guild)?.channels.find(({ id }) => id === channel);

/** The picked role, undefined when it is gone. */
export const roleIn = (bot: Seen, { guild, role }: Pick<ServerDiscord, "guild" | "role">) => bot?.guilds.find(({ id }) => id === guild)?.roles.find(({ id }) => id === role);

/** Why nobody gets the picked role. Never about the bot's own: it is not in the list, the bot checks it itself. */
export function roleProblem(bot: Seen, wanted: Pick<ServerDiscord, "guild" | "role">) {
  if (wanted.role === null) return null;
  const role = roleIn(bot, wanted);
  if (!role) return "gone";
  if (role.power) return "power";
  return role.canGive ? null : "tooHigh";
}

const isId = (id: unknown) => id === null || (typeof id === "string" && /^\d{17,20}$/.test(id));

/** What counts there before anything else is chosen. Another guild, or none, takes no channel or role along, and not the right to ban: nobody has given it there. */
export const keptIn = (guild: string | null, saved: ServerDiscord): ServerDiscord => (guild === saved.guild ? saved : { ...saved, channel: null, role: null, ban: false });

/** What changes as it would be saved. Throws when something is wrong. A guild the bot has left can stay, a channel or role that is gone too, but never in another guild. Only changes that say ban themselves have it in another one, and without a guild it is always off. */
export function checkServerDiscord(changes: Partial<ServerDiscord>, before: ServerDiscord, bot: Seen): ServerDiscord {
  const next = { ...keptIn(changes.guild === undefined ? before.guild : changes.guild, before), ...changes };
  const { guild, whitelist, report, ban, giveRole, events, status } = next;
  const same = next.channel === before.channel;
  const channel = same && guild !== before.guild ? null : next.channel;
  const sameRole = next.role === before.role;
  const role = sameRole && guild !== before.guild ? null : next.role;
  if (![guild, channel, role].every(isId)) throw new Error("Not an id of Discord");
  if (guild !== null && guild !== before.guild && !isIn(bot, guild)) throw new Error("The bot is not in this Discord server");
  if (channel !== null && !same && !channelIn(bot, { guild, channel })) throw new Error("The bot cannot write in this channel");
  // One that is too high can be moved in Discord, one with power would hand its rights to every player.
  if (role !== null && !sameRole && ["gone", "power"].includes(roleProblem(bot, { guild, role }) ?? "")) throw new Error("Players cannot get this role");
  if ([whitelist, report, ban, giveRole, status, ...BOT_EVENTS.map((event) => events[event])].some((on) => typeof on !== "boolean")) throw new Error("A switch is on or off");
  return { guild, whitelist, report, ban: guild !== null && ban, giveRole, role, channel, events: Object.fromEntries(BOT_EVENTS.map((event) => [event, events[event]])) as ServerDiscord["events"], status };
}

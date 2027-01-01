import { ChannelType, DiscordAPIError, OverwriteType, PermissionFlagsBits as Right, RateLimitError, RESTJSONErrorCodes as Code, type Client, type Guild, type GuildChannelCreateOptions } from "discord.js";
import { BOT_LIMITS, samePlace, type OwnPlace, type OwnReport, type Wanted } from "../../shared/bot.ts";
import { plain } from "../../shared/text.ts";
import { wordsOf, writeError } from "./log.ts";

/** What the backend said to an OwnReport. lost: nobody knows, the bot has to tell it again. */
export type Kept = "kept" | "refused" | "lost";
type Needed = Wanted["channels"][number];
/** One look at Discord. now is what is wanted at that moment, null once this login does not count any more or has no connection. */
type Look = { client: Client; tokenSetAt: number; now: () => Wanted | null };

// In seconds. How soon it asks again after a limit of Discord, whatever Discord says.
const SHORTEST_WAIT = 1;
const LONGEST_WAIT = 3600;

const DOTS = { online: "🟢", offline: "🔴" };
/** What the status channel of a server is called. */
export const statusName = (name: string, state: keyof typeof DOTS) => `${DOTS[state]} ${plain(name, BOT_LIMITS.name - 11)}: ${state}`;
/** Discord would write it like that itself. */
const logName = (name: string) => `${plain(name, BOT_LIMITS.name - 4).toLowerCase().replace(/\s+/g, "-")}-log`;

/** Everything about a new channel, its rights too: later the bot could not set them. Discord takes only rights that the bot has itself, so none but those of its invite can be in here. */
function optionsOf({ kind, name }: Needed, guild: Guild, parent?: string): GuildChannelCreateOptions {
  const rights = (everyone: { allow?: bigint[]; deny: bigint[] }, bot: bigint[]) => [
    { id: guild.id, type: OverwriteType.Role, ...everyone },
    { id: guild.client.user.id, type: OverwriteType.Member, allow: bot },
  ];
  if (kind === "category") return { name: "Minecraft", type: ChannelType.GuildCategory };
  if (kind === "log") return { name: logName(name ?? ""), type: ChannelType.GuildText, parent, permissionOverwrites: rights({ deny: [Right.ViewChannel] }, [Right.ViewChannel, Right.SendMessages]) };
  // Without Connect it could not rename it.
  return { name: statusName(name ?? "", "offline"), type: ChannelType.GuildVoice, parent, permissionOverwrites: rights({ allow: [Right.ViewChannel], deny: [Right.Connect] }, [Right.ViewChannel, Right.Connect]) };
}

export type Channels = {
  /** Makes what is missing and deletes what has to go, one look after the other. Only the newest waits. */
  look(next: Look): void;
  /** Whether a look left something undone that a new connection or the end of an outage can bring. */
  unfinished(): boolean;
  /** What this application made and the backend may not have stored yet, or what may be the one that Discord is making right now. */
  isFresh(application: string, guild: string, id: string): boolean;
  /** Whether Discord is making one right now. */
  isMaking(): boolean;
  /** Resolves once no look runs. */
  idle(): Promise<void>;
};

/** The bot's own channels in Discord. It touches only those whose id the backend stored after the bot made them, and deletes only voice channels of them. keep tells the backend. Tests give a shorter second. */
export function createChannels(keep: (report: OwnReport) => Promise<Kept>, second = 1000): Channels {
  /** For the whole life of the process, so that nothing is made twice while the backend is away. */
  let fresh: (OwnPlace & { id: string; application: string })[] = [];
  let next: Look | null = null;
  let running: Promise<void> | null = null;
  /** Nothing is left that a new connection or the end of an outage can bring. */
  let isDone = true;
  /** Where Discord is making one, and the channels that were there before. */
  let making: { guild: string; before: Set<string> } | null = null;
  /** Until when Discord lets an application do nothing more in a Discord server. */
  const limits = new Map<string, number>();
  let again: NodeJS.Timeout | undefined;
  /** What the log said at the last look. */
  let said = new Set<string>();

  /** False when it had to stop in the middle. */
  async function run(look: Look): Promise<boolean> {
    clearTimeout(again);
    const { client, tokenSetAt, now } = look;
    const first = now();
    const application = client.application?.id;
    if (!first || !application) return false;
    const saying = new Set<string>();
    /** In ms, until the first limit it met is over. */
    let pause = Infinity;
    const limitOf = (guild: string) => `${application} ${guild}`;
    const isLimited = (guild: string) => {
      const left = (limits.get(limitOf(guild)) ?? 0) - performance.now();
      if (left > 0) pause = Math.min(pause, left);
      return left > 0;
    };
    const failed = (error: unknown, guild: string) => {
      if (error instanceof RateLimitError) {
        const wait = Math.min(Math.max(error.retryAfter || 0, SHORTEST_WAIT * second), LONGEST_WAIT * second);
        limits.set(limitOf(guild), performance.now() + wait);
        return void isLimited(guild);
      }
      const words = wordsOf(error);
      if (!said.has(words)) writeError("The bot could not make or delete one of its channels, it tries again later", error);
      said.add(words);
      saying.add(words);
      // No answer from Discord.
      if (!(error instanceof DiscordAPIError)) isDone = false;
    };
    /** The Discord server, unless it has a limit or an outage: then its channels are not known. */
    const guildOf = (id: string) => {
      if (isLimited(id)) return null;
      const guild = client.guilds.cache.get(id);
      if (guild?.available) return guild;
      if (guild) isDone = false;
      return null;
    };
    const madeOf = (place: OwnPlace) => fresh.find((one) => one.application === application && samePlace(one, place));
    const needed = (place: OwnPlace) => now()?.channels.find((one) => samePlace(one, place));
    /** The id of what is there, null when it has to be made. */
    const thereOf = (one: Needed, guild: Guild) => [madeOf(one)?.id, one.id].find((id) => id && guild.channels.cache.has(id)) ?? null;
    const tell = async (id: string, place: OwnPlace | null) => (await keep({ tokenSetAt, id, place })) !== "lost";

    async function make(one: Needed, guild: Guild, parent?: string) {
      const { server, kind } = one;
      const place = { guild: guild.id, server, kind };
      making = { guild: guild.id, before: new Set(guild.channels.cache.keys()) };
      const { id } = await guild.channels.create(optionsOf(one, guild, parent)).finally(() => (making = null));
      fresh = [...fresh.filter((other) => other !== madeOf(place)), { ...place, id, application: application! }];
      return (await tell(id, place)) ? id : null;
    }

    fresh = fresh.filter((one) => one.application !== application || !first.own.includes(one.id));
    for (const { id, guild, server, kind } of fresh.filter((one) => one.application === application)) {
      if (!(await tell(id, { guild, server, kind }))) return false;
    }

    for (const { id } of first.remove) {
      const wanted = now();
      if (!wanted) return false;
      // Read again: it can be needed once more.
      const one = wanted.remove.find((other) => other.id === id);
      const guild = one && guildOf(one.guild);
      if (!guild) continue;
      const channel = guild.channels.cache.get(id);
      // Never one of another kind, or one that is somewhere else.
      if (channel ? channel.type !== ChannelType.GuildVoice : client.channels.cache.has(id)) continue;
      if (channel) {
        try {
          await channel.delete();
        } catch (error) {
          if (!(error instanceof DiscordAPIError) || error.code !== Code.UnknownChannel) {
            if (!now()) return false;
            failed(error, guild.id);
            continue;
          }
        }
      }
      if (!(await tell(id, null))) return false;
    }

    /** The Discord servers that let it make nothing more. */
    const closed = new Set<string>();
    for (const place of first.channels.filter(({ kind }) => kind !== "category")) {
      if (closed.has(place.guild)) continue;
      if (!now()) return false;
      const guild = guildOf(place.guild);
      const wanted = needed(place);
      if (!guild || !wanted || thereOf(wanted, guild)) continue;
      const category = needed({ guild: guild.id, server: null, kind: "category" });
      if (!category) continue;
      try {
        // A category somebody deleted comes back only with a new channel in it.
        const parent = thereOf(category, guild) ?? (await make(category, guild));
        if (!parent) return false;
        // All of it can be different by now.
        if (!now()) return false;
        const still = needed(place);
        if (still && guild.available && !(await make(still, guild, parent))) return false;
      } catch (error) {
        if (!now()) return false;
        failed(error, guild.id);
        if (error instanceof RateLimitError) continue;
        if (!(error instanceof DiscordAPIError)) break;
        if (error.status === 403 || error.code === Code.MaximumNumberOfGuildChannelsReached) closed.add(guild.id);
      }
    }
    said = saying;
    if (pause < Infinity) again = setTimeout(() => start(look), pause);
    return true;
  }

  async function work() {
    while (next) {
      const look = next;
      next = null;
      isDone = true;
      if (!(await run(look))) isDone = false;
    }
    running = null;
  }

  function start(look: Look) {
    next = look;
    running ??= work();
  }

  return {
    look: start,
    unfinished: () => !isDone,
    isFresh: (application, guild, id) => fresh.some((one) => one.application === application && one.id === id) || (making?.guild === guild && !making.before.has(id)),
    isMaking: () => making !== null,
    idle: async () => void (await running),
  };
}

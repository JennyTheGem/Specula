import { ChannelType, DiscordAPIError, RateLimitError, type Client, type VoiceChannel } from "discord.js";
import { BOT_LIMITS, type ShownState } from "../../shared/bot.ts";
import { plain } from "../../shared/text.ts";
import type { Look } from "./channels.ts";
import { wordsOf, writeError } from "./log.ts";

// In seconds. Discord lets the name of a channel change twice in 10 minutes. Its docs do not say so, only github.com/discord/discord-api-docs/issues/1909, and hasSublimit in @discordjs/rest.
const WINDOW = 600;
/** So long a number stays while nobody knows who plays, as after a restart of the backend, and so long it waits after no answer of Discord. */
const PATIENCE = 60;

// In seconds. How soon the bot asks again after a limit of Discord, whatever Discord says.
const SHORTEST_WAIT = 1;
const LONGEST_WAIT = 3600;
/** The same in ms. */
export const waitOf = (error: RateLimitError, second: number) => Math.min(Math.max(error.retryAfter || 0, SHORTEST_WAIT * second), LONGEST_WAIT * second);

const MAINTENANCE = "maintenance";
/** The end of the name. Null while the server starts or stops: then the name stays as it is. */
function endingOf({ state, players, maxPlayers, maintenance }: ShownState) {
  if (maintenance) return MAINTENANCE;
  if (state === "starting" || state === "stopping") return null;
  // Everyone can read it, and a crash is not for everyone.
  if (state !== "online") return "offline";
  return players === null ? "online" : `${players}/${maxPlayers}`;
}
const markOf = (ending: string) => (ending === MAINTENANCE ? "🟠" : ending === "offline" ? "🔴" : "🟢");
/** No ending is longer than that of maintenance, so the name is always cut at the same place. */
const nameWith = (name: string, ending: string) => `${markOf(ending)} ${plain(name, BOT_LIMITS.name - 4 - MAINTENANCE.length)}: ${ending}`;
/** What a new status channel is called. */
export const statusName = (name: string, state?: ShownState) => nameWith(name, (state && endingOf(state)) ?? "offline");

/** client is the login that compared it. wrote is what it is called as far as the bot knows, empty for nobody knows. times are the last two calls, until is when Discord lets it again, unknownSince when nobody knew any more who plays, failed the words of what went wrong, until a call works. */
type Named = { client: Client; wrote: string; times: number[]; until: number; unknownSince: number | null; isWriting: boolean; failed: string | null };

/** Keeps the names of the stored status channels as the servers are. look does what is possible now and comes back by itself for the rest. Tests give a shorter second. */
export function createNames(second = 1000) {
  const named = new Map<string, Named>();
  let latest: Look;
  let timer: NodeJS.Timeout | undefined;
  const wantedNow = () => latest.now()?.channels.filter(({ kind, id }) => kind === "status" && id !== null);

  async function write(id: string, one: Named, channel: VoiceChannel, name: string) {
    const { client } = one;
    const count = () => (one.times = [...one.times, performance.now()].slice(-2));
    one.isWriting = true;
    try {
      await channel.edit({ name });
      count();
      one.wrote = name;
      one.failed = null;
    } catch (error) {
      if (error instanceof RateLimitError) one.until = performance.now() + waitOf(error, second);
      else {
        count();
        if (!(error instanceof DiscordAPIError)) {
          // It may have been renamed.
          one.wrote = "";
          one.until = performance.now() + PATIENCE * second;
        } else if (one.client === client) one.wrote = name; // Refused: not again before the next change or login.
        if (one.failed === null && wantedNow()?.some((other) => other.id === id)) {
          const words = wordsOf(error);
          const isSaid = [...named.values()].some(({ failed }) => failed === words);
          one.failed = words;
          if (!isSaid) writeError("The bot could not rename a status channel, it tries again later", error);
        }
      }
    }
    one.isWriting = false;
    look(latest);
  }

  function look(next: Look) {
    latest = next;
    clearTimeout(timer);
    const wanted = wantedNow();
    if (!wanted) return;
    for (const id of named.keys()) if (!wanted.some((one) => one.id === id)) named.delete(id);
    const { client } = next;
    const states = next.now()!.states;
    const now = performance.now();
    let soonest = Infinity;
    for (const { id, guild: guildId, server, name } of wanted) {
      const guild = client.guilds.cache.get(guildId);
      const state = states.find((one) => one.server === server);
      if (!guild?.available || !state) continue;
      const channel = guild.channels.cache.get(id!);
      if (channel?.type !== ChannelType.GuildVoice) {
        named.delete(id!);
        continue;
      }
      const one = named.get(id!) ?? { client, wrote: channel.name, times: [], until: 0, unknownSince: null, isWriting: false, failed: null };
      named.set(id!, one);
      if (one.client !== client) Object.assign(one, { client, wrote: channel.name });
      // Maintenance that is over goes at once, also while the server starts or stops. Without an answer of Discord nobody knows what it wrote.
      const ending = endingOf(state) ?? ((one.wrote || channel.name).startsWith(markOf(MAINTENANCE)) ? "offline" : null);
      one.unknownSince = state.state === "online" && state.players === null ? (one.unknownSince ?? now) : null;
      if (ending === null || one.isWriting) continue;
      const text = nameWith(name ?? "", ending);
      if (text === one.wrote) continue;
      /** Only the number is different: the other call in the 10 minutes stays free for online, offline and maintenance. */
      const isNumber = one.wrote.replace(/: [^:]*$/, ": ") === text.slice(0, -ending.length);
      const free = (one.times.at(isNumber ? -1 : -2) ?? -Infinity) + WINDOW * second;
      const due = Math.max(one.until, free, isNumber && one.unknownSince !== null ? one.unknownSince + PATIENCE * second : 0);
      if (due <= now) void write(id!, one, channel, text);
      else soonest = Math.min(soonest, due - now);
    }
    if (soonest < Infinity) timer = setTimeout(() => look(latest), soonest);
  }

  return { look };
}

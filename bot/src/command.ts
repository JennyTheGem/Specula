import { isDeepStrictEqual } from "node:util";
import { ApplicationCommandOptionType, ApplicationCommandType, DiscordAPIError, Locale, RateLimitError, RESTJSONErrorCodes as Code, Routes, type APIApplicationCommand, type Client, type RESTPostAPIApplicationGuildCommandsJSONBody } from "discord.js";
import { wordsOf, writeError } from "./log.ts";
import { TEXTS } from "./texts.ts";

// In seconds. How soon it asks again after a limit of Discord, whatever Discord says.
const SHORTEST_WAIT = 1;
const LONGEST_WAIT = 3600;

/** For everyone in the Discord server. The name has no limits at Discord: one that does not fit gives a link too. */
export const COMMAND = {
  name: "whitelist",
  type: ApplicationCommandType.ChatInput,
  description: TEXTS.command.en,
  description_localizations: { [Locale.German]: TEXTS.command.de },
  default_member_permissions: null,
  options: [{ type: ApplicationCommandOptionType.String, name: "name", description: TEXTS.commandName.en, description_localizations: { [Locale.German]: TEXTS.commandName.de } }],
} satisfies RESTPostAPIApplicationGuildCommandsJSONBody;

const isOurs = ({ name, type }: APIApplicationCommand) => name === COMMAND.name && type === COMMAND.type;
/** Without what is empty or off, since Discord can leave that out or send it, and without its copies in one language. */
const bare = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(bare);
  if (typeof value !== "object" || value === null) return value;
  const isNothing = (one: unknown) => !one || (typeof one === "object" && Object.keys(one).length === 0);
  return Object.fromEntries(Object.entries(value).filter(([key, one]) => !isNothing(one) && !key.endsWith("_localized")).map(([key, one]) => [key, bare(one)]));
};
const parts = ({ description, description_localizations, name_localizations, options, default_member_permissions, nsfw }: Partial<APIApplicationCommand>) => bare({ description, description_localizations, name_localizations, options, default_member_permissions, nsfw });
const isSame = (one: APIApplicationCommand) => isDeepStrictEqual(parts(one), parts(COMMAND));

export type Command = {
  /** Adds and takes away what is different, one look after the other. What is known to be right costs no call. */
  look(): void;
  /** The bot can be new in this Discord server, or in any when none is named, whatever it knew. */
  forget(guild?: string): void;
};

/** Keeps /whitelist in the Discord servers where it works, for one login. Discord only lets it see and change commands of this application. isWanted says what is true at that moment, null once this login does not count any more or has no connection. */
export function keepCommand(client: Client<true>, isWanted: (guild: string) => boolean | null, second = 1000): Command {
  /** Whether it is there, for each Discord server where that is as wanted. Null from a call on until its answer comes. */
  const known = new Map<string, boolean | null>();
  let running = false;
  let again = false;
  let later: NodeJS.Timeout | undefined;
  /** What the log said at the last look. */
  let said = new Set<string>();

  async function set(guild: string, wanted: boolean) {
    const application = client.application.id;
    const path = Routes.applicationGuildCommands(application, guild);
    known.set(guild, null);
    // Asked first: Discord counts what is made, 200 a day.
    const there = ((await client.rest.get(path, { query: new URLSearchParams({ with_localizations: "true" }) })) as APIApplicationCommand[]).find(isOurs);
    // Then another look follows, or the next login.
    if (isWanted(guild) !== wanted) return;
    if (!wanted && there) await client.rest.delete(Routes.applicationGuildCommand(application, guild, there.id));
    // An older one with this name is replaced.
    if (wanted && !(there && isSame(there))) await client.rest.post(path, { body: COMMAND });
    // Not when it was forgotten meanwhile.
    if (known.has(guild)) known.set(guild, wanted);
  }

  /** In ms, until the first limit it met is over. */
  async function lookOnce() {
    let pause = Infinity;
    const saying = new Set<string>();
    for (const { id, available } of [...client.guilds.cache.values()]) {
      const wanted = isWanted(id);
      if (wanted === null) return Infinity;
      if (!available || known.get(id) === wanted) continue;
      try {
        await set(id, wanted);
      } catch (error) {
        if (isWanted(id) === null) return Infinity;
        // Invited without the right to add commands, so none of its is there.
        if (!wanted && error instanceof DiscordAPIError && error.code === Code.MissingAccess) {
          known.set(id, false);
          continue;
        }
        const limited = error instanceof RateLimitError;
        if (limited) {
          pause = Math.min(pause, Math.max(error.retryAfter || 0, SHORTEST_WAIT * second));
          if (error.retryAfter <= LONGEST_WAIT * second) continue;
        }
        const words = wordsOf(error);
        if (!said.has(words) && !saying.has(words)) writeError(limited ? "Discord lets the bot add no more /whitelist for hours, it tries again later" : "The bot could not add or take away /whitelist in a Discord server, it tries again later", error);
        saying.add(words);
      }
    }
    said = saying;
    return Math.min(pause, pause < Infinity ? LONGEST_WAIT * second : pause);
  }

  async function look() {
    again = true;
    if (running) return;
    running = true;
    while (again) {
      again = false;
      clearTimeout(later);
      const pause = await lookOnce();
      if (pause < Infinity) later = setTimeout(() => void look(), pause).unref();
    }
    running = false;
  }

  return { look: () => void look(), forget: (guild) => void (guild === undefined ? known.clear() : known.delete(guild)) };
}

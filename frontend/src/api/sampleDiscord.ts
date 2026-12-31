import { channelIn, checkServerDiscord, DEFAULT_SERVER_DISCORD, isBotToken, type Channel, type DiscordBot, type Guild, type ServerDiscord } from "./discord";

export const BOT_KINDS = ["online", "starting", "offline", "refused", "alone", "none"] as const;
/** alone: online, but in no Discord server. none: without a token. */
export type BotKind = (typeof BOT_KINDS)[number];

type Kept = Omit<DiscordBot, "guilds"> & { guilds: Omit<Guild, "servers">[] };

const DAY = 86_400_000;
const LOGIN = 1500;
// Discord's ids never start with a zero, so these are nobody's.
const channel = (id: number, name: string, category: string | null, open: boolean): Channel => ({ id: String(id).padStart(18, "0"), name, category, open });
const GUILDS = [
  {
    id: "000000000000000001",
    name: "Mossfox & Friends",
    mayBan: true,
    channels: [channel(101, "welcome", null, true), channel(102, "general", "Community", true), channel(103, "minecraft", "Community", true), channel(104, "team", "Team", false), channel(105, "server-log", "Team", false)],
  },
  { id: "000000000000000002", name: "Creative Corner", mayBan: false, channels: [channel(201, "general", null, true)] },
];
const SEEN = { name: "Specula", applicationId: "000000000000000000", guilds: GUILDS };
export const TOKEN_AGE = 58 * DAY;

/** The bot and what each server wants from it. The caller asks for the right and the password. */
export function createSampleDiscord(now: number, changed: () => void) {
  const first = (): Kept => ({ tokenSetAt: now - TOKEN_AGE, state: "online", ...SEEN });
  let bot: Kept | null = first();
  const wanted = new Map<string, ServerDiscord>([["survival", { ...DEFAULT_SERVER_DISCORD, guild: GUILDS[0].id, ban: true }]]);
  let login: ReturnType<typeof setTimeout> | undefined;

  const put = (next: Kept | null) => {
    // Whatever an older token was waiting for is over.
    clearTimeout(login);
    bot = next;
    changed();
  };
  const of = (id: string) => wanted.get(id) ?? DEFAULT_SERVER_DISCORD;
  const read = (): DiscordBot | null => bot && { ...bot, guilds: bot.guilds.map((guild) => ({ ...guild, servers: [...wanted].filter(([, { guild: id }]) => id === guild.id).map(([id]) => id) })) };

  return {
    read,
    of,
    /** Kept, but never given back. One that starts with "wrong" is refused. */
    setToken(token: string) {
      if (!isBotToken(token)) throw new Error("Not a bot token");
      const starting: Kept = { name: null, applicationId: null, guilds: [], ...bot, tokenSetAt: Date.now(), state: "starting" };
      put(starting);
      login = setTimeout(() => put(token.startsWith("wrong") ? { ...starting, state: "refused" } : { ...starting, state: "online", ...SEEN }), LOGIN);
    },
    removeToken: () => put(null),
    check: (id: string, patch: Partial<ServerDiscord>) => checkServerDiscord({ ...of(id), ...patch }, of(id), read()),
    save(id: string, next: ServerDiscord) {
      wanted.set(id, next);
      changed();
    },
    forget: (id: string) => void wanted.delete(id),
    /** A new install. */
    clear() {
      wanted.clear();
      put(null);
    },
    /** For the dev tools. */
    show: (kind: BotKind) => put(kind === "none" ? null : kind === "alone" ? { ...first(), guilds: [] } : { ...first(), state: kind }),
    /** Takes Discord's right to ban from the bot, or gives it back, in every Discord server. */
    allowBans() {
      if (bot) put({ ...bot, guilds: bot.guilds.map((guild) => ({ ...guild, mayBan: !bot!.guilds[0].mayBan })) });
    },
    hasChannel: (id: string) => channelIn(read(), of(id)) !== undefined,
    /** Someone deletes the picked channel in Discord. */
    loseChannel(id: string) {
      const gone = of(id).channel;
      if (bot) put({ ...bot, guilds: bot.guilds.map((guild) => ({ ...guild, channels: guild.channels.filter((one) => one.id !== gone) })) });
    },
    /** Turns /report on or off. Without a Discord server it gets one. */
    allowReports(id: string) {
      const { guild, report } = of(id);
      wanted.set(id, { ...of(id), guild: guild ?? GUILDS[0].id, report: guild === null || !report });
      changed();
    },
    end: () => clearTimeout(login),
  };
}

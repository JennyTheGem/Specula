import { channelIn, checkServerDiscord, DEFAULT_SERVER_DISCORD, isBotToken, readServerDiscord, roleProblem, type Channel, type DiscordBot, type Guild, type DiscordRole, type ServerDiscord } from "./discord";

export const BOT_KINDS = ["online", "starting", "offline", "refused", "alone", "none"] as const;
/** alone: online, but in no Discord server. none: without a token. */
export type BotKind = (typeof BOT_KINDS)[number];

type Kept = Omit<DiscordBot, "guilds" | "hasAddress"> & { guilds: Omit<Guild, "servers">[] };

const DAY = 86_400_000;
const LOGIN = 1500;
// Discord's ids never start with a zero, so these are nobody's.
const channel = (id: number, name: string, category: string | null, open: boolean): Channel => ({ id: String(id).padStart(18, "0"), name, category, open });
const role = (id: number, name: string, is: Partial<DiscordRole> = {}): DiscordRole => ({ id: String(id).padStart(18, "0"), name, canGive: true, power: false, ...is });
const GUILDS: Kept["guilds"] = [
  {
    id: "000000000000000001",
    name: "Mossfox & Friends",
    mayBan: true,
    mayGiveRoles: true,
    roles: [role(111, "Admin", { canGive: false, power: true }), role(112, "Founder", { canGive: false }), role(113, "Moderator", { power: true }), role(114, "Builder"), role(115, "Player")],
    channels: [channel(101, "welcome", null, true), channel(102, "general", "Community", true), channel(103, "minecraft", "Community", true), channel(104, "team", "Team", false), channel(105, "server-log", "Team", false)],
  },
  { id: "000000000000000002", name: "Creative Corner", mayBan: false, mayGiveRoles: false, roles: [role(211, "Member")], channels: [channel(201, "general", null, true)] },
];
const SEEN = { name: "Specula", applicationId: "000000000000000000", isPublic: false, guilds: GUILDS };
export const TOKEN_AGE = 58 * DAY;

/** The bot and what each server wants from it. The caller asks for the right and the password. */
export function createSampleDiscord(now: number, changed: () => void) {
  const first = (): Kept => ({ tokenSetAt: now - TOKEN_AGE, state: "online", ...SEEN });
  let bot: Kept | null = first();
  const wanted = new Map<string, ServerDiscord>([["survival", { ...DEFAULT_SERVER_DISCORD, guild: GUILDS[0].id, ban: true }]]);
  let login: ReturnType<typeof setTimeout> | undefined;
  // Of the install, not of the bot: PUBLIC_URL in .env.
  let hasAddress = true;

  const put = (next: Kept | null) => {
    // Whatever an older token was waiting for is over.
    clearTimeout(login);
    bot = next;
    changed();
  };
  const of = (id: string) => readServerDiscord(wanted.get(id));
  const read = (): DiscordBot | null => bot && { ...bot, hasAddress, guilds: bot.guilds.map((guild) => ({ ...guild, servers: [...wanted].filter(([, { guild: id }]) => id === guild.id).map(([id]) => id) })) };

  return {
    read,
    of,
    /** Kept, but never given back. What the bot of an older one saw is gone. One that starts with "wrong" is refused. */
    setToken(token: string) {
      if (!isBotToken(token)) throw new Error("Not a bot token");
      const starting: Kept = { name: null, applicationId: null, isPublic: null, guilds: [], tokenSetAt: Date.now(), state: "starting" };
      put(starting);
      login = setTimeout(() => put(token.startsWith("wrong") ? { ...starting, state: "refused" } : { ...starting, state: "online", ...SEEN }), LOGIN);
    },
    removeToken: () => put(null),
    check: (id: string, patch: Partial<ServerDiscord>) => checkServerDiscord(patch, of(id), read()),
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
    /** The same for the right to manage roles. */
    allowRoles() {
      if (bot) put({ ...bot, guilds: bot.guilds.map((guild) => ({ ...guild, mayGiveRoles: !bot!.guilds[0].mayGiveRoles })) });
    },
    /** Everyone can add the bot, or nobody else again. Without one that was online there is one first. */
    togglePublic() {
      const is = bot?.applicationId ? bot : first();
      put({ ...is, isPublic: !is.isPublic });
    },
    /** Takes the public address away, or gives it back. Without a bot there is one first. */
    toggleAddress() {
      hasAddress = !hasAddress;
      if (bot) changed();
      else put(first());
    },
    /** What happens to the picked role in Discord: it is too high, gets power, is deleted, is back. A server without one gets one first. */
    stepRole(id: string) {
      if (!bot) return;
      const guild = GUILDS.find((one) => one.id === of(id).guild) ?? GUILDS[0];
      const picked = guild.roles.find((one) => one.id === of(id).role) ?? guild.roles.at(-1)!;
      const now = { ...of(id), guild: guild.id, giveRole: true, role: picked.id };
      const problem = roleProblem(read(), now);
      wanted.set(id, now);
      const next = problem === null ? { canGive: false, power: false } : problem === "tooHigh" ? { canGive: true, power: true } : { canGive: true, power: false };
      const roles = guild.roles.flatMap((one) => (one.id !== picked.id ? [one] : problem === "power" ? [] : [{ ...one, ...next }]));
      put({ ...bot, guilds: bot.guilds.map((one) => (one.id === guild.id ? { ...one, roles } : one)) });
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

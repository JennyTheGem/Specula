import { ChannelType, Events, PermissionFlagsBits as Right, type Client, type Guild } from "discord.js";
import { BOT_LIMITS, type BotGuild, type BotReport } from "../../shared/bot.ts";

/** What any member can have. Every other right gives a role power, also one that Discord adds later. */
const HARMLESS = [
  Right.CreateInstantInvite,
  Right.AddReactions,
  Right.PrioritySpeaker,
  Right.Stream,
  Right.ViewChannel,
  Right.SendMessages,
  Right.SendTTSMessages,
  Right.EmbedLinks,
  Right.AttachFiles,
  Right.ReadMessageHistory,
  Right.UseExternalEmojis,
  Right.Connect,
  Right.Speak,
  Right.UseVAD,
  Right.ChangeNickname,
  Right.UseApplicationCommands,
  Right.RequestToSpeak,
  Right.CreatePublicThreads,
  Right.CreatePrivateThreads,
  Right.UseExternalStickers,
  Right.SendMessagesInThreads,
  Right.UseEmbeddedActivities,
  Right.UseSoundboard,
  Right.CreateGuildExpressions,
  Right.CreateEvents,
  Right.UseExternalSounds,
  Right.SendVoiceMessages,
  Right.SetVoiceChannelStatus,
  Right.SendPolls,
  Right.UseExternalApps,
].reduce((all, right) => all | right);
const hasPower = (rights: bigint) => (rights & ~HARMLESS) !== 0n;

type Placed = { rawPosition: number; id: string };
const isOlder = (a: Placed, b: Placed) => BigInt(a.id) < BigInt(b.id);
const byPlace = (a: Placed, b: Placed) => a.rawPosition - b.rawPosition || (isOlder(a, b) ? -1 : 1);
/** Of roles the higher number is above. discord.js counts all of them for each look, too slow for a long list. */
const isAbove = (a: Placed, b: Placed) => a.rawPosition > b.rawPosition || (a.rawPosition === b.rawPosition && isOlder(a, b));

/** The channels that give someone power, each with its Discord server and the ids of those it gives it to. */
export type Strong = Map<string, { guild: string; ids: string[] }>;
type RawChannel = { id: string; guild_id: string; permission_overwrites?: { id: string; allow: string }[] };

/** Reads what Discord sends itself, since discord.js drops a channel of a kind it does not know. onChange hears that a channel is different. */
export function watchChannels(client: Client, onChange: () => void): Strong {
  const strong: Strong = new Map();
  const note = (guild: string, { id, permission_overwrites }: RawChannel) => {
    // Then they are as they were.
    if (!permission_overwrites) return;
    const ids = permission_overwrites.filter(({ allow }) => hasPower(BigInt(allow ?? 0))).map(({ id }) => id);
    if (ids.length > 0) strong.set(id, { guild, ids });
    else strong.delete(id);
  };
  client.on(Events.Raw, ({ t, d }: { t: string; d: unknown }) => {
    if (t === "GUILD_CREATE") {
      const { id, channels } = d as { id: string; channels?: RawChannel[] };
      // Without them it has an outage.
      if (!channels) return;
      for (const [channel, { guild }] of strong) if (guild === id) strong.delete(channel);
      for (const channel of channels) note(id, channel);
    } else if (/^CHANNEL_(CREATE|UPDATE|DELETE)$/.test(t)) {
      const channel = d as RawChannel;
      if (t === "CHANNEL_DELETE") strong.delete(channel.id);
      else note(channel.guild_id, channel);
      onChange();
    }
  });
  return strong;
}

function readGuild(guild: Guild, strong: Strong, isOwn: (guild: string, channel: string) => boolean): BotGuild {
  const { me } = guild.members;
  const { everyone } = guild.roles;
  const strongSomewhere = new Set([...strong.values()].flatMap((channel) => (channel.guild === guild.id ? channel.ids : [])));
  const mayGiveRoles = me?.permissions.has(Right.ManageRoles) ?? false;
  const highest = me?.roles.highest;

  const channels = [...guild.channels.cache.values()]
    .filter((channel) => channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
    .filter(({ id }) => !isOwn(guild.id, id))
    .filter((channel) => me && channel.permissionsFor(me).has([Right.ViewChannel, Right.SendMessages]))
    // Those without a category are above all of them.
    .sort((a, b) => (a.parent === b.parent ? byPlace(a, b) : !a.parent ? -1 : !b.parent ? 1 : byPlace(a.parent, b.parent)));
  const roles = [...guild.roles.cache.values()].filter(({ id, managed }) => id !== everyone.id && !managed).sort((a, b) => (isAbove(a, b) ? -1 : 1));

  return {
    id: guild.id,
    name: guild.name,
    mayBan: me?.permissions.has(Right.BanMembers) ?? false,
    mayGiveRoles,
    channels: channels.map((channel) => ({ id: channel.id, name: channel.name, category: channel.parent?.name ?? null, open: channel.permissionsFor(everyone).has(Right.ViewChannel) })),
    roles: roles.map((role) => ({ id: role.id, name: role.name, canGive: mayGiveRoles && isAbove(highest!, role), power: hasPower(role.permissions.bitfield) || strongSomewhere.has(role.id) })),
  };
}

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

type Online = Extract<BotReport, { state: "online" }>;
/** The same, no larger than the backend takes it: what is too much goes from the end of the longest lists. */
export function fit(report: Online): Online {
  const guilds = report.guilds.slice(0, BOT_LIMITS.guilds).map((guild) => ({ ...guild, channels: guild.channels.slice(0, BOT_LIMITS.channels), roles: guild.roles.slice(0, BOT_LIMITS.roles) }));
  const next = { ...report, guilds };
  let over = bytesOf(next) - BOT_LIMITS.report;
  if (over <= 0) return next;
  const lists = guilds
    .flatMap(({ channels, roles }): unknown[][] => [channels, roles])
    .map((list) => {
      const sizes = list.map((item) => bytesOf(item) + 1);
      return { list, sizes, size: sizes.reduce((sum, size) => sum + size, 0) };
    });
  while (over > 0) {
    const longest = lists.reduce((a, b) => (b.size > a.size ? b : a));
    const last = longest.sizes.pop();
    if (last === undefined) break;
    longest.list.pop();
    longest.size -= last;
    // The only one had no comma.
    over -= longest.sizes.length > 0 ? last : last - 1;
  }
  return next;
}

/** Everything the backend wants to know of a bot that is online. isOwn: whether it made a channel itself, or may have. isPublic: what Discord last said. */
export function readBot(client: Client<true>, tokenSetAt: number, strong: Strong, isOwn: (guild: string, channel: string) => boolean, isPublic: boolean | null): Online {
  // One that has an outage since the login has only its id.
  const [away, guilds] = client.guilds.cache.partition(({ name }) => name === undefined);
  const inOrder = [...guilds.values()].sort((a, b) => a.joinedTimestamp - b.joinedTimestamp || (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  return fit({ tokenSetAt, state: "online", name: client.user.username, applicationId: client.application.id, isPublic, guilds: inOrder.slice(0, BOT_LIMITS.guilds).map((guild) => readGuild(guild, strong, isOwn)), away: [...away.keys()].slice(0, BOT_LIMITS.guilds) });
}

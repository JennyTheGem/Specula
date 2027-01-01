import { Client, ClientApplication, ClientUser, GatewayIntentBits, PermissionFlagsBits as Right } from "discord.js";
import { expect, test } from "vitest";
import { BOT_LIMITS, type BotGuild } from "../../shared/bot.ts";
import { fit, readBot, watchChannels } from "./guilds.ts";

const id = (n: number) => String(10n ** 17n + BigInt(n));
const BOT = id(1);
const OWN = id(50);
const TEXT = Right.ViewChannel | Right.SendMessages;
const over = (who: string, allow: bigint, deny = 0n) => ({ id: who, type: who === BOT ? 1 : 0, allow: String(allow), deny: String(deny) });
const role = (n: number, position: number, permissions = 0n, more = {}) => ({ id: id(n), name: `role ${n}`, position, permissions: String(permissions), managed: false, hoist: false, mentionable: false, color: 0, ...more });
const channel = (n: number, position: number, more = {}) => ({ id: id(n), name: `channel ${n}`, type: 0, position, parent_id: null, permission_overwrites: [], ...more });
type Raw = { id: string; name?: string; joined_at?: string; roles?: object[]; channels?: object[]; members?: object[]; [more: string]: unknown };
/** A Discord server as the gateway sends it. The bot has the role 3 at place 5, everyone may read and write. */
const guild = ({ rights = 0n, everyone = TEXT, roles = [], ...more }: { rights?: bigint; everyone?: bigint; roles?: object[]; [more: string]: unknown } = {}): Raw => ({
  id: id(2),
  name: "Mossfox & Friends",
  joined_at: "2026-01-01T00:00:00Z",
  owner_id: id(9),
  roles: [role(2, 0, everyone), role(3, 5, rights, { managed: true }), ...roles],
  channels: [],
  members: [{ user: { id: BOT, username: "Specula" }, roles: [id(3)], joined_at: "2026-01-01T00:00:00Z" }],
  ...more,
});

/** discord.js with what the gateway would have told it, never connected. */
function read(...guilds: Raw[]) {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const made = client as unknown as { user: unknown; application: unknown; guilds: { _add(raw: object): void } };
  made.user = new (ClientUser as unknown as new (client: Client, raw: object) => ClientUser)(client, { id: BOT, username: "Specula" });
  made.application = new (ClientApplication as unknown as new (client: Client, raw: object) => ClientApplication)(client, { id: id(8) });
  const strong = watchChannels(client, () => {});
  for (const raw of guilds) {
    client.emit("raw", { t: "GUILD_CREATE", d: raw }, 0);
    made.guilds._add(raw);
  }
  return readBot(client as Client<true>, 1000, strong, (_, channel) => channel === OWN, true);
}
const only = (raw: Raw) => read(raw).guilds[0];

test("it has the name and the id of the bot, and its Discord servers in the order it joined them", () => {
  const plain = guild();
  expect(read(guild({ id: id(4), name: "Later", joined_at: "2026-02-01T00:00:00Z", roles: [role(4, 0, TEXT)] }), plain, { id: id(5), unavailable: true })).toEqual({
    tokenSetAt: 1000,
    state: "online",
    name: "Specula",
    applicationId: id(8),
    isPublic: true,
    guilds: [{ id: id(2), name: "Mossfox & Friends", mayBan: false, mayGiveRoles: false, channels: [], roles: [] }, expect.objectContaining({ id: id(4), name: "Later" })],
    // With an outage since the login nobody knows its name yet.
    away: [id(5)],
  });
});

test("only the channels it can see and write in, in Discord's order, with their category", () => {
  const { channels } = only(
    guild({
      channels: [
        channel(20, 1, { parent_id: id(31) }),
        channel(21, 0, { parent_id: id(31) }),
        channel(22, 0, { parent_id: id(30) }),
        channel(24, 3),
        channel(50, 3),
        channel(23, 3),
        channel(25, 9, { type: 5 }),
        channel(26, 0, { permission_overwrites: [over(id(2), 0n, Right.ViewChannel)] }),
        channel(27, 0, { permission_overwrites: [over(id(2), 0n, Right.SendMessages)] }),
        channel(28, 4, { permission_overwrites: [over(id(2), 0n, Right.ViewChannel), over(id(3), TEXT)] }),
        channel(29, 5, { permission_overwrites: [over(id(2), 0n, TEXT), over(BOT, TEXT)] }),
        channel(30, 2, { type: 4, name: "Below" }),
        channel(31, 1, { type: 4, name: "Above" }),
        ...[2, 13, 14, 15].map((type, n) => channel(40 + n, 0, { type })),
      ],
    }),
  );
  expect(channels.map(({ id: of, category, open }) => [Number(BigInt(of) - 10n ** 17n), category, open])).toEqual([
    [23, null, true],
    [24, null, true],
    [28, null, false],
    [29, null, false],
    [25, null, true],
    [21, "Above", true],
    [20, "Above", true],
    [22, "Below", true],
  ]);
});

test("an administrator sees every channel, and one that is not open to everyone stays that way", () => {
  const raw = (rights: bigint) => guild({ rights, everyone: 0n, channels: [channel(20, 0)] });
  expect(only(raw(Right.Administrator)).channels).toMatchObject([{ open: false }]);
  expect(only(raw(0n)).channels).toEqual([]);
});

test.each([
  ["nothing", 0n, false, false],
  ["the right to ban", Right.BanMembers, true, false],
  ["the right to manage roles", Right.ManageRoles, false, true],
  ["administrator", Right.Administrator, true, true],
])("with %s it says what it may do", (_, rights, mayBan, mayGiveRoles) => {
  const { roles, ...seen } = only(guild({ rights, roles: [role(10, 1)] }));
  expect(seen).toMatchObject({ mayBan, mayGiveRoles });
  expect(roles).toEqual([{ id: id(10), name: "role 10", canGive: mayGiveRoles, power: false }]);
});

test("without its own member it may do nothing", () => {
  expect(only(guild({ rights: Right.Administrator, members: [], channels: [channel(20, 0)], roles: [role(10, 1)] }))).toMatchObject({ mayBan: false, mayGiveRoles: false, channels: [], roles: [{ canGive: false }] });
});

test("roles are in Discord's order, without everyone and those of bots, and only what is below its own can be given", () => {
  const { roles } = only(guild({ rights: Right.ManageRoles, roles: [role(10, 1), role(12, 4), role(11, 4), role(13, 6), role(14, 5), role(1, 5), role(15, 2, 0n, { managed: true })] }));
  // At the same place the older one is above.
  expect(roles.map(({ id: of, canGive }) => [Number(BigInt(of) - 10n ** 17n), canGive])).toEqual([[13, false], [1, false], [14, true], [11, true], [12, true], [10, true]]);
});

const POWER = ["Administrator", "KickMembers", "BanMembers", "ModerateMembers", "ManageGuild", "ManageRoles", "ManageChannels", "ManageMessages", "ManageThreads", "ManageWebhooks", "ManageNicknames", "ManageGuildExpressions", "ManageEmojisAndStickers", "ManageEvents", "MuteMembers", "DeafenMembers", "MoveMembers", "MentionEveryone", "ViewAuditLog", "ViewGuildInsights", "ViewCreatorMonetizationAnalytics", "PinMessages", "BypassSlowmode"];
const RIGHTS: [string, bigint][] = [...Object.entries(Right), ["one nobody knows yet", 1n << 60n], ["another one", 1n << 47n]];
test.each(RIGHTS)("%s: power in the role or in only one channel, or none", (name, right) => {
  const power = POWER.includes(name) || !(name in Right);
  const { roles } = only(
    guild({
      rights: Right.ManageRoles,
      roles: [role(10, 3, right | TEXT), role(11, 2, TEXT), role(12, 1, TEXT), role(13, 0, TEXT), role(14, 0, TEXT), role(15, 0, TEXT)],
      // Also in a voice channel and in one of a kind nobody knows yet. Taken away is not given.
      channels: [channel(20, 0), ...[2, 99].map((type, n) => channel(21 + n, 0, { type, permission_overwrites: [over(id(11 + 3 * n), right), over(id(12 + 3 * n), 0n, right)] }))],
    }),
  );
  expect(roles.map((one) => [one.name, one.power, one.canGive])).toEqual([["role 10", power, true], ["role 11", power, true], ["role 12", false, true], ["role 13", false, true], ["role 14", power, true], ["role 15", false, true]]);
});

const NAME = "\u{1F98A}".repeat(100);
const full = (guilds: number, channels: number, roles: number, name = NAME): BotGuild[] =>
  Array.from({ length: guilds }, (_, g) => ({
    id: id(g),
    name,
    mayBan: false,
    mayGiveRoles: false,
    channels: Array.from({ length: channels }, (_, n) => ({ id: id(1000 * g + n), name, category: name, open: false })),
    roles: Array.from({ length: roles }, (_, n) => ({ id: id(1000 * g + n), name, canGive: false, power: false })),
  }));
const report = (guilds: BotGuild[]) => ({ tokenSetAt: 1000, state: "online" as const, name: NAME, applicationId: id(8), isPublic: null, guilds, away: [] });
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

test("more than there is room for is left out: first by number, then from the end of the longest lists", () => {
  const some = report(full(2, 3, 3));
  expect(fit(some)).toEqual(some);
  const many = fit(report(full(BOT_LIMITS.guilds + 1, BOT_LIMITS.channels + 1, BOT_LIMITS.roles + 1, "x")));
  expect([many.guilds.length, many.guilds[49].channels.length, many.guilds[49].roles.length]).toEqual([BOT_LIMITS.guilds, BOT_LIMITS.channels, BOT_LIMITS.roles]);

  const before = report(full(50, 500, 250));
  before.guilds[3] = { ...before.guilds[3], channels: before.guilds[3].channels.slice(0, 5) };
  const sent = fit(before);
  expect(bytes(sent)).toBeLessThanOrEqual(BOT_LIMITS.report);
  // No more than needed: one more item is about 900 bytes.
  expect(bytes(sent)).toBeGreaterThan(BOT_LIMITS.report - 1000);
  expect(sent.guilds).toHaveLength(50);
  expect(sent.guilds[3].channels).toEqual(before.guilds[3].channels);
  for (const [n, { channels, roles }] of sent.guilds.entries()) {
    expect(channels).toEqual(before.guilds[n].channels.slice(0, channels.length));
    expect(roles).toEqual(before.guilds[n].roles.slice(0, roles.length));
    expect(channels.length > 0 && roles.length > 0).toBe(true);
  }
});

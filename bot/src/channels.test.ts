import { Client, DefaultRestOptions } from "discord.js";
import { expect, onTestFinished, test, vi } from "vitest";
import { samePlace, type BotReport, type OwnPlace, type OwnReport, type ShownState, type Wanted } from "../../shared/bot.ts";
import { tick, until } from "../../shared/testTime.ts";
import type { Kept } from "./channels.ts";
import { createDiscord } from "./discord.ts";
import { statusName } from "./names.ts";
import { testDiscord, testGuild, testId, type RawChannel } from "./testDiscord.ts";
import { stopTime } from "./testTime.ts";

const [TOKEN, OTHER] = ["one", "two"].map((name) => `made-up-${name}.of-the.bot-token`);
const [ONE, TWO] = [testId(1000), testId(2000)];
const [BOT, APP, OTHER_APP] = [1, 8, 7].map(testId);
/** In ms: more than the bot gathers changes for. */
const LOOK = 3000;
/** In ms, longer than the bot needs for anything it does by itself, limits of Discord aside. */
const SLOW = 10_000;
/** View Channels, Connect, Send Messages and Manage Channels, and everyone has nothing. */
const INVITE = 1051664n;
const closedGuild = (n: number) => {
  const guild = testGuild(n);
  const [everyone, player, bot] = guild.roles as { permissions: string }[];
  return { ...guild, channels: [...(guild.channels as object[])], roles: [{ ...everyone, permissions: "0" }, player, { ...bot, permissions: String(INVITE) }] };
};
type Server = { guild: string | null; log?: boolean; status?: boolean; name?: string } & Partial<Omit<ShownState, "server">>;

/** The real discord.js at a made up Discord, and a backend that keeps ids as bot/channels.ts there does. The time of all three stands still until a test moves it. */
async function started(servers: Record<string, Server> = { survival: { guild: ONE } }) {
  const time = stopTime();
  const discord = await testDiscord();
  discord.bots.set(TOKEN, [closedGuild(1), closedGuild(2)]);
  const log: string[] = [];
  for (const name of ["log", "error", "warn"] as const) vi.spyOn(console, name).mockImplementation((...all) => void log.push(all.join(" ")));
  const reports: BotReport[] = [];
  let packets = 0;
  const { login } = Client.prototype;
  vi.spyOn(Client.prototype, "login").mockImplementation(function (this: Client, token) {
    this.on("raw", () => void packets++);
    return login.call(this, token);
  });
  /** Calls to Discord that have no answer yet, and news of the backend on their way. */
  let open = 0;
  const makeRequest: typeof DefaultRestOptions.makeRequest = (...call) => {
    open++;
    return DefaultRestOptions.makeRequest(...call).finally(() => open--);
  };
  const it = {
    servers,
    /** What the bot was asked for so far. */
    asked: [] as OwnPlace[],
    /** kind and server of each stored id. */
    stored: new Map<string, { guild: string; server: string | null; kind: string; application: string }>(),
    told: [] as OwnReport[],
    messages: [] as Wanted["messages"],
    answer: null as Kept | null,
    application: APP,
    token: TOKEN as string | null,
    tokenSetAt: 1 as number | null,
    wanted(): Wanted {
      const mine = [...it.stored].filter(([, one]) => one.application === it.application);
      const idOf = (guild: string, server: string | null, kind: string) => mine.find(([, one]) => one.guild === guild && one.server === server && one.kind === kind)?.[0] ?? null;
      const needed = Object.entries(it.servers).flatMap(([server, { guild, log = true, status = true, name = server }]) => (guild ? [...(log ? ["log" as const] : []), ...(status ? ["status" as const] : [])].map((kind) => ({ guild, server, kind, name, id: idOf(guild, server, kind) })) : []));
      const categories = [...new Set(needed.map(({ guild }) => guild))].map((guild) => ({ guild, server: null, kind: "category" as const, name: null, id: idOf(guild, null, "category") }));
      const channels = [...categories, ...needed];
      const states = needed.filter(({ kind }) => kind === "status").map(({ server }) => {
        const { state = "offline", players = null, maxPlayers = 20, maintenance = false } = it.servers[server];
        return { server, state, players, maxPlayers, maintenance };
      });
      return { token: it.token, tokenSetAt: it.tokenSetAt, channels, remove: mine.filter(([id, { kind }]) => kind === "status" && !channels.some((one) => one.id === id)).map(([id, { guild }]) => ({ id, guild })), own: mine.map(([id]) => id), whitelist: [], states, messages: it.messages };
    },
    /** opened: as after a new connection to the backend. */
    send(opened = true) {
      const wanted = it.wanted();
      it.asked.push(...wanted.channels);
      bot.want(wanted, opened);
    },
    /** All is calm for a while. */
    async settled() {
      await time.becomes(() => reports.at(-1)?.state, "online", LOOK);
      const done = () => (open ? NaN : discord.calls.length + it.told.length);
      for (let before = NaN; before !== done(); ) {
        before = done();
        await time.pass(LOOK);
      }
    },
    /** Comes back once the bot heard of something that happens in Discord. */
    async heard(happens: () => unknown) {
      const before = packets;
      happens();
      await until(() => packets > before);
      await tick();
    },
    async change(servers: Record<string, Server>) {
      it.servers = servers;
      it.send();
      await it.settled();
    },
    made: () => discord.calls.filter(({ method }) => method === "POST").map(({ path, body }) => `${path.split("/")[2] === ONE ? 1 : 2} ${body?.name}`),
    deleted: () => discord.calls.filter(({ method }) => method === "DELETE").map(({ path }) => path.split("/")[2]),
    idOf: (kind: string, server: string | null = "survival", guild = ONE) => [...it.stored].find(([, one]) => one.kind === kind && one.server === server && one.guild === guild)![0],
    offered: () => reports.flatMap((report) => (report.state === "online" ? report.guilds.flatMap(({ channels }) => channels.map(({ name }) => name)) : [])),
  };
  const keep = async (report: OwnReport): Promise<Kept> => {
    it.told.push(report);
    if (it.answer) return it.answer;
    const { id, place, tokenSetAt } = report;
    const { channels, remove } = it.wanted();
    if (tokenSetAt !== it.tokenSetAt) return "refused";
    if (!place) {
      if (!remove.some((one) => one.id === id)) return "refused";
      it.stored.delete(id);
    } else {
      if (!it.asked.some((one) => samePlace(one, place))) return "refused";
      const old = channels.find((one) => samePlace(one, place))?.id;
      if (old) it.stored.delete(old);
      it.stored.set(id, { ...place, application: it.application });
    }
    // It comes while the bot goes on with the next one, whatever the time does.
    open++;
    void tick().then(() => {
      open--;
      it.send();
    });
    return "kept";
  };
  const make = () => createDiscord({ tell: (report) => void (report && reports.push(report)), keep, link: async () => null, told: async () => "kept", isOpen: () => true }, { rest: { ...discord.options.rest, makeRequest } });
  let bot = make();
  onTestFinished(async () => {
    const closed = bot.close();
    // A call without an answer would hold it up.
    discord.close();
    await closed;
  });
  const restart = async () => {
    await bot.close();
    bot = make();
    it.send();
    await it.settled();
  };
  return Object.assign(it, time, { discord, log, reports, restart, bot: () => bot });
}
const both = { survival: { guild: ONE }, creative: { guild: ONE } };
const overwrite = (id: string, allow: number, deny: number) => ({ id, type: id === BOT ? 1 : 0, allow: String(allow), deny: String(deny) });

test("one category and two channels, each with exactly its rights in the call that makes it", async () => {
  const it = await started();
  it.send();
  await it.settled();
  const category = it.idOf("category", null);
  expect(it.discord.calls).toEqual([
    { method: "POST", path: `/guilds/${ONE}/channels`, body: { name: "Minecraft", type: 4 } },
    { method: "POST", path: `/guilds/${ONE}/channels`, body: { name: "survival-log", type: 0, parent_id: category, permission_overwrites: [overwrite(ONE, 0, 1024), overwrite(BOT, 1024 + 2048, 0)] } },
    { method: "POST", path: `/guilds/${ONE}/channels`, body: { name: "🔴 survival: offline", type: 2, parent_id: category, permission_overwrites: [overwrite(ONE, 1024, 1048576), overwrite(BOT, 1024 + 1048576, 0)] } },
  ]);
  expect(it.told.map(({ place, tokenSetAt }) => [place?.kind, tokenSetAt])).toEqual([["category", 1], ["log", 1], ["status", 1]]);
  expect(it.discord.channelsOf(ONE).slice(1).map(({ id }) => id)).toEqual([...it.stored.keys()]);
});

test("a second server shares the category, and nothing is made again after a restart, a new connection or another login", async () => {
  const it = await started();
  it.send();
  await it.settled();
  await it.change(both);
  const all = ["1 Minecraft", "1 survival-log", "1 🔴 survival: offline", "1 creative-log", "1 🔴 creative: offline"];
  expect(it.made()).toEqual(all);
  await it.restart();
  it.send();
  it.discord.drop(4000);
  await it.becomes(() => it.discord.logins.length, 3, 700);
  await it.settled();
  it.tokenSetAt = 2;
  it.send();
  await it.settled();
  expect([it.made(), it.deleted(), it.discord.logins.length]).toEqual([all, [], 4]);
});

test("a channel and a category with the same names that somebody else made are never used, and never go", async () => {
  const it = await started();
  const theirs = [it.discord.add(ONE, "Minecraft", 4), it.discord.add(ONE, "survival-log", 0), it.discord.add(ONE, "🔴 survival: offline", 2)];
  it.send();
  await it.settled();
  expect(it.made()).toHaveLength(3);
  expect(it.discord.calls[1].body?.parent_id).not.toBe(theirs[0].id);
  const own = it.idOf("status");
  await it.change({ survival: { guild: null } });
  expect(it.deleted()).toEqual([own]);
  for (const one of theirs) expect(it.discord.channelsOf(ONE)).toContain(one);
});

test.each<[string, Record<string, Server>, string[]]>([
  ["moved", { survival: { guild: TWO } }, ["2 Minecraft", "2 survival-log", "2 🔴 survival: offline"]],
  ["untied", { survival: { guild: null } }, []],
  ["without its status", { survival: { guild: ONE, status: false } }, []],
  ["removed", {}, []],
])("of a server that is %s only the stored status channel goes, and back again only that one is made", async (_, servers, more) => {
  const it = await started();
  it.send();
  await it.settled();
  const first = it.made();
  const [log, status] = [it.idOf("log"), it.idOf("status")];
  await it.change(servers);
  expect([it.deleted(), it.made().slice(3)]).toEqual([[status], more]);
  expect(it.discord.channelsOf(ONE).map(({ name }) => name)).toEqual(["general", "Minecraft", "survival-log"]);
  await it.change({ survival: { guild: ONE } });
  expect(it.made().slice(3 + more.length)).toEqual([first[2]]);
  expect([it.idOf("log"), it.deleted().length]).toEqual([log, more.length ? 2 : 1]);
});

test("it deletes only what is stored as a voice channel of that Discord server", async () => {
  const it = await started({});
  const text = it.discord.add(ONE, "general-2", 0);
  const category = it.discord.add(ONE, "Talk", 4);
  const voice = it.discord.add(TWO, "Voice", 2);
  for (const one of [text, category, voice]) it.stored.set(one.id, { guild: ONE, server: "survival", kind: "status", application: APP });
  it.send();
  await it.settled();
  expect([it.discord.calls, it.told]).toEqual([[], []]);
});

test("one that somebody deleted is made again at the next change or login, never at once", async () => {
  const it = await started(both);
  it.send();
  await it.settled();
  const [log, status] = [it.idOf("log"), it.idOf("status")];
  for (const id of [log, status]) await it.heard(() => it.discord.remove(id));
  // Also when the backend only connects again.
  it.send();
  await it.settled();
  it.discord.drop(4000);
  await it.becomes(() => it.discord.logins.length, 2, 700);
  await it.settled();
  expect(it.made()).toHaveLength(5);
  await it.change({ ...both, creative: { guild: ONE, name: "Mossy" } });
  expect(it.made().slice(5)).toEqual(["1 survival-log", "1 🔴 survival: offline"]);
  it.discord.remove(it.idOf("status"));
  await it.restart();
  expect([it.made().slice(7), it.deleted()]).toEqual([["1 🔴 survival: offline"], []]);
  // One that had to go is only forgotten.
  const gone = it.idOf("status");
  await it.heard(() => it.discord.remove(gone));
  await it.change({ creative: both.creative });
  expect([it.deleted(), it.stored.has(gone), it.stored.has(it.idOf("log"))]).toEqual([[], false, true]);
});

test("a category that somebody deleted comes back with the next new channel", async () => {
  const it = await started();
  it.send();
  await it.settled();
  const old = it.idOf("category", null);
  it.discord.remove(old);
  await it.restart();
  expect(it.made()).toHaveLength(3);
  await it.change(both);
  expect(it.made().slice(3)).toEqual(["1 Minecraft", "1 creative-log", "1 🔴 creative: offline"]);
  expect([it.idOf("category", null) === old, it.discord.calls.at(-1)?.body?.parent_id]).toEqual([false, it.idOf("category", null)]);
});

const count = (log: string[]) => log.filter((line) => line.startsWith("The bot could not"));
test.each([
  [50013, 403, 1],
  [30013, 400, 1],
  // Such as a full category: another server can still be fine.
  [50035, 400, 2],
])("when Discord refuses with %i it says so once without names, and tries again at the next change", async (code, status, tries) => {
  const it = await started({ survival: { guild: ONE, log: false }, creative: { guild: ONE, log: false }, lobby: { guild: TWO, log: false } });
  it.discord.refuse = ({ path, body }) => (path.includes(ONE) && body?.type === 2 ? { status, code } : undefined);
  it.send();
  await it.settled();
  await it.settled();
  expect(it.made().filter((name) => name.startsWith("1 🔴"))).toHaveLength(tries);
  // The other Discord server has its own.
  expect(it.made()).toContain("2 🔴 lobby: offline");
  expect(count(it.log)).toEqual([`The bot could not make or delete one of its channels, it tries again later (DiscordAPIError, code ${code}, status ${status}, method POST).`]);
  it.discord.refuse = () => undefined;
  await it.change({ ...it.servers, lobby: { guild: null } });
  expect(it.discord.channelsOf(ONE).map(({ name }) => name)).toEqual(["general", "Minecraft", "🔴 survival: offline", "🔴 creative: offline"]);
});

test("a status channel Discord does not let it delete stays stored, and one that is gone already is forgotten", async () => {
  const it = await started(both);
  it.send();
  await it.settled();
  const ids = [it.idOf("status"), it.idOf("status", "creative")];
  it.discord.refuse = ({ path }) => (path.endsWith(ids[0]) ? { status: 403, code: 50013 } : path.endsWith(ids[1]) ? { status: 404, code: 10003 } : undefined);
  await it.change({});
  expect(ids.map((id) => it.stored.has(id))).toEqual([true, false]);
  expect(count(it.log)).toHaveLength(1);
  it.discord.refuse = () => undefined;
  await it.restart();
  expect([it.stored.has(ids[0]), it.discord.channelsOf(ONE).filter(({ type }) => type === 2).map(({ id }) => id)]).toEqual([false, [ids[1]]]);
});

test("while the backend is away it makes no more than one, and tells that one again later", async () => {
  const it = await started();
  it.answer = "lost";
  it.send();
  await it.settled();
  expect(it.made()).toEqual(["1 Minecraft"]);
  // It comes back with the same as before, and is still away.
  it.send();
  await it.settled();
  it.tokenSetAt = 2;
  it.send();
  await it.settled();
  expect([it.made(), new Set(it.told.map(({ id }) => id)).size]).toEqual([["1 Minecraft"], 1]);
  it.answer = null;
  it.send();
  await it.settled();
  expect([it.made(), it.stored.size]).toEqual([["1 Minecraft", "1 survival-log", "1 🔴 survival: offline"], 3]);
});

test.each([
  ["while Discord makes it", 2, null],
  ["while Discord makes the category", 1, null],
  ["and the backend hears of it only later", 2, "lost" as const],
])("a status channel nobody wants any more %s does not stay", async (_, calls, answer) => {
  const it = await started({ survival: { guild: ONE, log: false } });
  it.discord.slowAnswer = SLOW;
  it.send();
  await it.becomes(() => it.made().length, calls, calls * SLOW);
  it.answer = answer;
  await it.change({});
  await it.settled();
  it.answer = null;
  it.send();
  await it.settled();
  expect([it.deleted().length, [...it.stored.values()].map(({ kind }) => kind)]).toEqual([calls - 1, ["category"]]);
  expect(it.discord.channelsOf(ONE).map(({ name }) => name)).toEqual(["general", "Minecraft"]);
});

test("a log channel nobody wants any more while Discord makes it stays as its own", async () => {
  const it = await started({ survival: { guild: ONE, status: false } });
  it.discord.slowAnswer = SLOW;
  it.send();
  await it.becomes(() => it.made().length, 2, 2 * SLOW);
  it.servers = {};
  it.send();
  await it.pass(LOOK);
  const again = it.restart();
  await it.becomes(() => it.told.length, 2, SLOW);
  await again;
  expect([it.deleted(), [...it.stored.values()].map(({ kind }) => kind), new Set(it.offered())]).toEqual([[], ["category", "log"], new Set(["general"])]);
});

test("slow answers make nothing twice, however often something changes", async () => {
  const it = await started(both);
  it.discord.slowAnswer = 5000;
  for (let n = 0; n < 15; n++) {
    it.servers = { ...both, creative: { guild: ONE, name: `Mossy ${n}` } };
    it.send();
    await it.pass(2000);
  }
  await it.settled();
  await it.settled();
  expect([it.made().length, it.stored.size, it.deleted()]).toEqual([5, 5, []]);
});

test("one that is needed again while the one before it is deleted stays", async () => {
  const it = await started(both);
  it.send();
  await it.settled();
  const [first, second] = [it.idOf("status"), it.idOf("status", "creative")];
  it.discord.slowAnswer = SLOW;
  it.servers = {};
  it.send();
  await it.becomes(it.deleted, [first]);
  await it.change({ creative: { guild: ONE } });
  await it.settled();
  expect([it.deleted(), it.idOf("status", "creative"), it.made().length]).toEqual([[first], second, 5]);
});

test("a limit of Discord is waited for, and nothing is there twice", async () => {
  const it = await started();
  let calls = 0;
  it.discord.refuse = () => (++calls % 2 ? { status: 429, code: 0 } : undefined);
  it.send();
  await it.becomes(() => it.stored.size, 3, SLOW);
  expect([calls, it.discord.channelsOf(ONE).length, count(it.log)]).toEqual([6, 4, []]);
});

/** In ms. */
const LIMIT = 90_000;
const LONG_LIMIT = { status: 429, code: 20028, retryAfter: LIMIT / 1000 };
const isOnline = (report?: BotReport) => report?.state === "online" && report;

test("a long limit in one Discord server holds up nothing else, and nobody asks there again before it is over", async () => {
  const it = await started({ survival: { guild: ONE }, lobby: { guild: TWO } });
  it.discord.refuse = ({ path }) => (path.includes(ONE) ? LONG_LIMIT : undefined);
  it.send();
  await it.becomes(it.made, ["1 Minecraft", "2 Minecraft", "2 lobby-log", "2 🔴 lobby: offline"], SLOW);
  const joined = closedGuild(3);
  it.discord.bots.get(TOKEN)!.push(joined);
  it.discord.send("GUILD_CREATE", joined);
  it.discord.remove(testId(1003));
  await it.becomes(() => { const last = isOnline(it.reports.at(-1)); return last && [last.guilds.length, last.guilds[0].channels]; }, [3, []], LOOK);
  for (let n = 0; n < 5; n++) await it.change({ ...it.servers, creative: { guild: ONE, name: `Mossy ${n}` } });
  expect(it.made()).toHaveLength(4);
  it.discord.refuse = () => undefined;
  await it.becomes(() => it.stored.size, 8, LIMIT);
  expect([it.made().length, count(it.log)]).toEqual([9, []]);
});

test("a limit for everything holds up every Discord server", async () => {
  const it = await started({ survival: { guild: ONE }, lobby: { guild: TWO } });
  it.discord.refuse = () => ({ ...LONG_LIMIT, global: true });
  it.send();
  await it.settled();
  expect(it.made()).toEqual(["1 Minecraft"]);
});

test.each([
  [null, 3, 999],
  [3_000_000, 0, SLOW],
])("after a limit of %s seconds it asks again, but not in a loop", async (retryAfter, more, calm) => {
  const it = await started();
  it.discord.refuse = () => ({ ...LONG_LIMIT, retryAfter });
  it.send();
  const tries = () => it.made().length;
  await it.becomes(tries, 1);
  for (let n = 0; n < more; n++) await it.pause(1000, tries);
  await it.pass(calm);
  expect(tries()).toBe(1 + more);
  // Node takes a longer one for none at all.
  expect(Math.max(...vi.mocked(setTimeout).mock.calls.map(([, ms = 0]) => ms))).toBeLessThan(2 ** 31);
});

test.each<[string, (it: Awaited<ReturnType<typeof started>>) => void]>([
  ["without a token", (it) => Object.assign(it, { token: null, tokenSetAt: null })],
  ["with a token that is replaced", (it) => Object.assign(it, { token: OTHER, tokenSetAt: 2, application: OTHER_APP, servers: {} })],
])("%s during a limit the call that waited is never sent", async (_, stop) => {
  const it = await started();
  it.discord.bots.set(OTHER, it.discord.bots.get(TOKEN)!);
  it.discord.applications.set(OTHER, OTHER_APP);
  it.discord.refuse = () => LONG_LIMIT;
  it.send();
  await it.settled();
  expect(it.made()).toHaveLength(1);
  it.discord.refuse = () => undefined;
  stop(it);
  it.send();
  await it.drift(LIMIT + SLOW, 5000);
  expect([it.made(), it.discord.channelsOf(ONE).map(({ name }) => name)]).toEqual([["1 Minecraft"], ["general"]]);
});

test("a status channel that is needed again during a limit stays", async () => {
  const it = await started();
  it.send();
  await it.settled();
  it.discord.refuse = () => LONG_LIMIT;
  await it.change({ survival: { guild: ONE, status: false } });
  it.discord.refuse = () => undefined;
  await it.change({ survival: { guild: ONE } });
  await it.drift(LIMIT + SLOW, 5000);
  expect([it.deleted().length, it.stored.size, it.discord.channelsOf(ONE).length]).toEqual([1, 3, 4]);
});

test("while Discord takes long to make one, the bot still tells how it is", async () => {
  const it = await started();
  it.discord.slowAnswer = 4 * SLOW;
  it.send();
  await it.becomes(() => it.made().length, 1);
  const joined = closedGuild(3);
  it.discord.bots.get(TOKEN)!.push(joined);
  it.discord.send("GUILD_CREATE", joined);
  await it.becomes(() => { const last = isOnline(it.reports.at(-1)); return last && last.guilds.length; }, 3, LOOK);
  it.discord.closesWith = 4000;
  it.discord.drop(4000);
  await it.becomes(() => it.reports.at(-1)?.state, "starting", LOOK);
  expect(it.told).toEqual([]);
});

test("an answer that takes longer than 15 seconds is waited for", async () => {
  const it = await started({ survival: { guild: ONE, log: false } });
  it.discord.slowAnswer = 40_000;
  it.send();
  await it.becomes(() => it.stored.size, 2, 100_000);
  expect([it.made().length, count(it.log)]).toEqual([2, []]);
});

test("one that Discord makes while the connection is gone is not made twice", async () => {
  const it = await started();
  it.discord.refuse = () => {
    if (it.discord.calls.length === 1) it.discord.drop(4000);
    return undefined;
  };
  it.send();
  await it.becomes(() => it.stored.size, 3, SLOW);
  expect(it.made()).toEqual(["1 Minecraft", "1 survival-log", "1 🔴 survival: offline"]);
});

// Discord may have made the channel before it failed.
test.each<["cut" | { status: number; code: number }]>([["cut"], [{ status: 500, code: 0 }]])("a call that ends with %j is not sent a second time by itself", async (end) => {
  const it = await started();
  it.discord.refuse = () => end;
  it.send();
  await it.settled();
  await it.drift(3 * SLOW, 1000);
  expect(it.made()).toEqual(["1 Minecraft"]);
  expect(count(it.log)).toHaveLength(1);
});

test("who joins and leaves or hears of their request never makes it try again what Discord did not answer, a new connection to the backend does", async () => {
  const it = await started();
  it.discord.refuse = () => "cut";
  it.send();
  await it.settled();
  const told = it.reports.length;
  for (const players of [1, 2, 3, 2, 1]) {
    it.servers = { survival: { guild: ONE, state: "online", players } };
    it.send(false);
    await it.pass(LOOK);
  }
  for (const id of [1, 2]) {
    it.messages = [{ id, discordId: testId(900 + id), server: "survival", player: "Mossfox", accepted: true, language: "en", askAgain: null, maintenance: false }];
    it.send(false);
    await it.pass(LOOK);
  }
  expect([it.made().length, it.reports.length, it.discord.direct.length]).toEqual([1, told, 2]);
  it.discord.refuse = () => undefined;
  it.send();
  await it.settled();
  expect(it.made()).toHaveLength(4);
});

test.each<[string, (it: Awaited<ReturnType<typeof started>>) => void]>([
  ["without a token", (it) => Object.assign(it, { token: null, tokenSetAt: null }).send()],
  ["with a token Discord refuses", (it) => Object.assign(it, { token: "made-up-wrong.of-the.bot-token", tokenSetAt: 2 }).send()],
  ["without a connection", (it) => {
    it.discord.closesWith = 4000;
    it.discord.drop(4000);
  }],
])("%s the rest is not made and not deleted", async (_, stop) => {
  const it = await started();
  it.discord.slowAnswer = SLOW;
  it.send();
  await it.becomes(() => it.made().length, 1);
  stop(it);
  await it.drift(3 * SLOW, 500);
  expect([it.made(), it.deleted(), it.told.length]).toEqual([["1 Minecraft"], [], 1]);
});

test("another application makes its own and never touches the old ones, which count again when it is back", async () => {
  const it = await started();
  it.discord.bots.set(OTHER, it.discord.bots.get(TOKEN)!);
  it.discord.applications.set(OTHER, OTHER_APP);
  it.send();
  await it.settled();
  const old = [...it.stored.keys()];
  Object.assign(it, { token: OTHER, tokenSetAt: 2, application: OTHER_APP });
  it.send();
  await it.settled();
  const own = it.discord.calls.slice(3).map(({ body }) => body?.name);
  expect(own).toEqual(["Minecraft", "survival-log", "🔴 survival: offline"]);
  const status = [...it.stored].find(([, one]) => one.kind === "status" && one.application === OTHER_APP)![0];
  await it.change({});
  expect(it.deleted()).toEqual([status]);
  Object.assign(it, { token: TOKEN, tokenSetAt: 3, application: APP });
  await it.change({ survival: { guild: ONE } });
  expect([it.made().length, it.deleted().length]).toEqual([6, 1]);
  expect(it.discord.channelsOf(ONE).map(({ id }) => id)).toEqual(expect.arrayContaining(old));
});

test("a Discord server with an outage is left alone until it is back", async () => {
  const it = await started();
  it.send();
  await it.settled();
  const status = it.idOf("status");
  const guild = it.discord.bots.get(TOKEN)![0];
  await it.heard(() => it.discord.send("GUILD_DELETE", { id: ONE, unavailable: true }));
  await it.heard(() => it.discord.remove(it.idOf("log")));
  await it.change({ survival: { guild: ONE, status: false }, creative: { guild: ONE } });
  expect([it.made().length, it.deleted(), it.stored.size]).toEqual([3, [], 3]);
  it.discord.send("GUILD_CREATE", guild);
  await it.settled();
  expect([it.deleted(), it.made().slice(3)]).toEqual([[status], ["1 survival-log", "1 creative-log", "1 🔴 creative: offline"]]);
});

test("its own channels are never told as ones to pick, also those no server needs any more", async () => {
  const it = await started();
  it.send();
  await it.settled();
  await it.change({});
  await it.restart();
  // The bot can write in its log channel.
  expect(it.discord.channelsOf(ONE).map(({ name }) => name)).toContain("survival-log");
  expect(new Set(it.offered())).toEqual(new Set(["general"]));
});

test("while Discord makes one it is not told as one to pick, and those others make meanwhile are told later", async () => {
  const it = await started({ survival: { guild: ONE, status: false } });
  it.discord.slowAnswer = SLOW;
  it.send();
  await it.becomes(() => it.made().length, 2, 2 * SLOW);
  await it.heard(() => it.discord.add(ONE, "other", 0));
  await it.settled();
  expect([it.stored.size, new Set(it.offered())]).toEqual([2, new Set(["general", "other"])]);
});

test("one that others made while Discord refused the bot's is told too", async () => {
  const it = await started();
  it.discord.slowAnswer = SLOW;
  it.discord.refuse = () => ({ status: 403, code: 50013 });
  it.send();
  await it.becomes(() => it.made().length, 1);
  it.discord.add(ONE, "other", 0);
  await it.becomes(() => it.offered().includes("other"), true, 2 * SLOW);
});

test("a bot that stops tells of the channel it is making first", async () => {
  const it = await started();
  it.discord.slowAnswer = SLOW;
  it.send();
  await it.becomes(() => it.made().length, 1);
  const closed = it.bot().close().then(() => [it.told.length, it.stored.size, it.made().length]);
  await it.pass(SLOW);
  expect(await closed).toEqual([1, 1, 1]);
  it.tokenSetAt = 2;
  it.send();
  await it.pass(LOOK);
  expect(it.discord.logins).toEqual([TOKEN]);
});

test("names are as Discord takes them", async () => {
  const long = `  Moss\n\u0000fox\u2028${"\u{1F98A}".repeat(150)}`;
  const it = await started({ survival: { guild: ONE, name: long } });
  it.send();
  await it.settled();
  const names = it.discord.channelsOf(ONE).slice(2).map(({ name }: RawChannel) => name);
  expect(names.map((name) => [...name].length)).toEqual([100, 96]);
  expect(names).toEqual([expect.stringMatching(/^moss-fox-\u{1F98A}+-log$/u), expect.stringMatching(/^🔴 Moss fox \u{1F98A}+: offline$/u)]);
  const online = { server: "survival", state: "online" as const, players: 1000, maxPlayers: 1000, maintenance: false };
  const all = [statusName(long), statusName(long, online), statusName(long, { ...online, players: null }), statusName(long, { ...online, maintenance: true })];
  expect(all.map((name) => name.split(": ")[1])).toEqual(["offline", "1000/1000", "online", "maintenance"]);
  // All cut at the same place.
  expect(new Set(all.map((name) => name.slice(2).split(": ")[0].trim())).size).toBe(1);
  expect(Math.max(...all.map((name) => [...name].length))).toBe(100);
});

const MINUTE = 60_000;
/** One server with only its status channel, and whatever else is said of it. */
const only = (more: Partial<Server> = {}) => ({ survival: { guild: ONE, log: false, ...more } });
const playing = (players: number | null) => only({ state: "online", players });
const OFFLINE = only({ state: "offline", players: 0 });
/** The names the status channels got, one for each call. */
const renamed = (it: Awaited<ReturnType<typeof started>>) => it.discord.calls.filter(({ method }) => method === "PATCH").map(({ body }) => body?.name);

/** Its channel is there. news is what the backend says while its connection stays, and so many ms after it. */
async function named(servers: Record<string, Server> = OFFLINE) {
  const it = await started(servers);
  it.send();
  await it.settled();
  const news = async (servers: Record<string, Server>, ms = 1000) => {
    it.servers = servers;
    it.send(false);
    await it.drift(ms, 5000);
  };
  return Object.assign(it, { news, names: () => renamed(it), nameThere: (id = it.idOf("status")) => it.discord.channelsOf(ONE).find((one) => one.id === id)?.name });
}

test.each<[string, Partial<Server>, string]>([
  ["online", { state: "online", players: 5 }, "🟢 survival: 5/20"],
  ["online, and nobody knows how many play", { state: "online" }, "🟢 survival: online"],
  ["starting", { state: "starting" }, "🔴 survival: offline"],
  ["stopping", { state: "stopping", players: 5 }, "🔴 survival: offline"],
  ["crashed", { state: "crashed", players: 0 }, "🔴 survival: offline"],
  ["under maintenance", { state: "online", players: 5, maintenance: true }, "🟠 survival: maintenance"],
  ["starting under maintenance", { state: "starting", maintenance: true }, "🟠 survival: maintenance"],
])("the channel of a server that is %s has the right name in the call that makes it", async (_, more, name) => {
  const it = await named(only(more));
  expect([it.made(), it.names()]).toEqual([["1 Minecraft", `1 ${name}`], []]);
});

test("online and offline show at once with only the name in the call, and the number once in 10 minutes with the newest", async () => {
  const it = await named();
  const { permission_overwrites } = it.discord.channelsOf(ONE).at(-1)!;
  await it.news(playing(0));
  expect(it.discord.calls.slice(2)).toEqual([{ method: "PATCH", path: `/channels/${it.idOf("status")}`, body: { name: "🟢 survival: 0/20" } }]);
  for (let players = 1; players <= 10; players++) await it.news(playing(players), 5000);
  await it.drift(8 * MINUTE, 5000);
  expect(it.names()).toHaveLength(1);
  // One that came back meanwhile costs nothing.
  await it.news(playing(0), 5 * MINUTE);
  expect(it.names()).toHaveLength(1);
  await it.news(playing(3));
  await it.news(playing(4));
  await it.news(playing(5), 9 * MINUTE);
  // The other one of Discord's two is still free.
  await it.news(OFFLINE);
  expect(it.names().slice(1)).toEqual(["🟢 survival: 3/20", "🔴 survival: offline"]);
  await it.news(playing(6), 20 * MINUTE);
  expect(it.names().slice(3)).toEqual(["🟢 survival: 6/20"]);
  expect(it.discord.channelsOf(ONE).at(-1)).toMatchObject({ name: "🟢 survival: 6/20", permission_overwrites });
});

test("a restart costs no rename, and nobody in Discord can tell a crash from a stop", async () => {
  const it = await named(playing(5));
  for (const state of ["stopping", "starting"] as const) for (const players of [5, 0, null]) await it.news(only({ state, players }), MINUTE);
  await it.news(playing(5), MINUTE);
  expect(it.names()).toEqual([]);
  await it.news(only({ state: "crashed", players: 0 }));
  await it.news(OFFLINE);
  expect(it.names()).toEqual(["🔴 survival: offline"]);
});

test("with both used up it waits for the next one and then sends only the newest", async () => {
  const it = await named();
  await it.news(playing(1), 2 * MINUTE);
  await it.news(OFFLINE, 2 * MINUTE);
  for (const players of [2, 3]) {
    await it.news(playing(players), MINUTE);
    await it.news(OFFLINE, 1000);
  }
  await it.news(playing(4), 3 * MINUTE);
  expect(it.names()).toEqual(["🟢 survival: 1/20", "🔴 survival: offline"]);
  await it.drift(2 * MINUTE, 5000);
  expect(it.names().slice(2)).toEqual(["🟢 survival: 4/20"]);
});

test("another name of the server shows at once", async () => {
  const it = await named(playing(1));
  await it.news(playing(2));
  await it.news(only({ state: "online", players: 2, name: "Mossy" }));
  expect(it.names()).toEqual(["🟢 survival: 2/20", "🟢 Mossy: 2/20"]);
});

test("a name that is the start of the old one is another name too, and after a colon in it the number still waits", async () => {
  const lobby = (name: string, players: number) => only({ state: "online", players, name });
  const it = await named(lobby("Lobby: West", 1));
  await it.news(lobby("Lobby: West", 2));
  await it.news(lobby("Lobby: West", 3), MINUTE);
  expect(it.names()).toEqual(["🟢 Lobby: West: 2/20"]);
  await it.news(lobby("Lobby", 3));
  expect(it.names().slice(1)).toEqual(["🟢 Lobby: 3/20"]);
});

test("a new login starts no new count and no new wait", async () => {
  const servers = { ...OFFLINE, creative: { guild: ONE, log: false } };
  const it = await named(servers);
  const id = it.idOf("status");
  const creative = { guild: ONE, log: false, state: "online" as const, players: 1 };
  await it.news({ ...playing(1), creative: servers.creative });
  await it.news(servers);
  // Discord asks for a wait for the other one.
  it.discord.refuse = ({ path }) => (path.endsWith(id) ? undefined : { ...LONG_LIMIT, retryAfter: 300 });
  await it.news({ ...playing(2), creative });
  it.discord.refuse = () => undefined;
  const before = ["🟢 survival: 1/20", "🔴 survival: offline", "🟢 creative: 1/20"];
  expect(it.names()).toEqual(before);
  it.tokenSetAt = 2;
  it.send();
  await it.settled();
  await it.drift(4 * MINUTE, 5000);
  expect([it.names(), it.log.filter((line) => line.startsWith("Online in Discord")).length]).toEqual([before, 2]);
  await it.drift(7 * MINUTE, 5000);
  expect(it.names().slice(3)).toEqual(["🟢 creative: 1/20", "🟢 survival: 2/20"]);
});

test("a refusal that comes after a new login does not count for the new one", async () => {
  const it = await named();
  it.discord.slowAnswer = 30_000;
  it.discord.refuse = ({ method }) => (method === "PATCH" ? { status: 403, code: 50013 } : undefined);
  await it.news(playing(1));
  it.discord.refuse = () => undefined;
  it.tokenSetAt = 2;
  it.send();
  await it.becomes(() => it.reports.at(-1), expect.objectContaining({ tokenSetAt: 2, state: "online" }), LOOK);
  expect(it.names()).toHaveLength(1);
  await it.drift(11 * MINUTE, 5000);
  expect([it.names().length, it.nameThere()]).toEqual([2, "🟢 survival: 1/20"]);
});

test("several that Discord refuses for the same reason are one line in the log", async () => {
  const servers = (players: number) => Object.fromEntries(["survival", "creative", "lobby"].map((name) => [name, { guild: ONE, log: false, state: "online" as const, players }]));
  const it = await named(servers(1));
  const lobby = it.idOf("status", "lobby");
  it.discord.refuse = ({ path }) => (path.endsWith(lobby) ? { status: 404, code: 10003 } : { status: 403, code: 50013 });
  await it.news(servers(2), 11 * MINUTE);
  await it.news(servers(3), MINUTE);
  expect(it.names()).toHaveLength(6);
  expect(count(it.log).sort()).toEqual([expect.stringContaining("code 10003"), expect.stringContaining("code 50013")]);
});

test("a number stays for a minute while nobody knows who plays, as after a restart of the backend", async () => {
  const it = await named(playing(5));
  await it.news(playing(null), MINUTE - 5000);
  await it.news(playing(5), 2 * MINUTE);
  await it.news(playing(null), MINUTE - 5000);
  expect(it.names()).toEqual([]);
  await it.drift(10_000, 1000);
  expect(it.names()).toEqual(["🟢 survival: online"]);
});

test.each([[30, 25_000, 10_000], [1200, 19 * MINUTE, 2 * MINUTE]])("when Discord says to wait %i seconds only this channel waits, and then gets the newest", async (retryAfter, before, after) => {
  const servers = { ...OFFLINE, creative: { guild: ONE, log: false } };
  const it = await named(servers);
  const id = it.idOf("status");
  it.discord.refuse = ({ path }) => (path.endsWith(id) ? { ...LONG_LIMIT, retryAfter } : undefined);
  await it.news({ ...servers, ...playing(1) });
  await it.becomes(it.names, ["🟢 survival: 1/20"]);
  it.discord.refuse = () => undefined;
  const rest = { creative: { guild: ONE, log: false, state: "online" as const, players: 9 } };
  await it.news({ ...playing(2), ...rest, lobby: { guild: TWO } });
  // The three channels of the lobby are made one after the other.
  await it.becomes(() => [it.names(), it.made().at(-1)], [["🟢 survival: 1/20", "🟢 creative: 9/20"], "2 🔴 lobby: offline"]);
  await it.news({ ...playing(3), ...rest }, before);
  await it.becomes(() => [it.names().length, it.deleted().length], [2, 1]);
  await it.drift(after, 1000);
  await it.becomes(() => [it.names().slice(2), count(it.log)], [["🟢 survival: 3/20"], []]);
});

test.each<[string, object]>([
  ["without a token", { token: null, tokenSetAt: null }],
  ["with a token Discord refuses", { token: "made-up-wrong.of-the.bot-token", tokenSetAt: 2 }],
])("%s the rename that waited is never sent", async (_, change) => {
  const it = await named();
  it.discord.refuse = ({ method }) => (method === "PATCH" ? LONG_LIMIT : undefined);
  await it.news(playing(1));
  it.discord.refuse = () => undefined;
  Object.assign(it, change);
  it.send();
  await it.drift(20 * MINUTE, 5000);
  expect(it.names()).toHaveLength(1);
  Object.assign(it, { token: TOKEN, tokenSetAt: 3, servers: playing(2) });
  it.send();
  await it.becomes(() => it.names().slice(1), ["🟢 survival: 2/20"], LOOK);
});

test("without a connection nothing is sent, and the newest right after it", async () => {
  const it = await named();
  it.discord.closesWith = 4000;
  it.discord.drop(4000);
  await it.becomes(() => it.reports.at(-1)?.state, "starting", LOOK);
  await it.news(playing(1), 5000);
  await it.news(playing(2), 5000);
  expect(it.names()).toEqual([]);
  it.discord.closesWith = 0;
  await it.becomes(it.names, ["🟢 survival: 2/20"], 6 * MINUTE);
  const guild = it.discord.bots.get(TOKEN)![0];
  await it.heard(() => it.discord.send("GUILD_DELETE", { id: ONE, unavailable: true }));
  await it.news(OFFLINE);
  expect(it.names()).toHaveLength(1);
  it.discord.send("GUILD_CREATE", guild);
  await it.becomes(() => it.names().slice(1), ["🔴 survival: offline"], LOOK);
});

test("who renamed it by hand gets no fight: it comes back at the next change or login, and a login with the right name writes nothing", async () => {
  const it = await named(playing(1));
  await it.restart();
  await it.news(playing(1), 11 * MINUTE);
  expect(it.names()).toEqual([]);
  const channel = it.discord.channelsOf(ONE).at(-1)!;
  const byHand = () => it.heard(() => it.discord.send("CHANNEL_UPDATE", { ...Object.assign(channel, { name: "Party" }), guild_id: ONE }));
  await byHand();
  it.send();
  await it.drift(11 * MINUTE, 5000);
  expect(it.names()).toEqual([]);
  await it.news(playing(2));
  await byHand();
  await it.restart();
  expect([it.names(), it.nameThere()]).toEqual([["🟢 survival: 2/20", "🟢 survival: 2/20"], "🟢 survival: 2/20"]);
  // The same with a new login of a bot that goes on, once Discord lets it again.
  await it.drift(11 * MINUTE, 5000);
  await byHand();
  it.tokenSetAt = 2;
  it.send();
  await it.settled();
  expect([it.names().length, it.nameThere()]).toEqual([3, "🟢 survival: 2/20"]);
});

test.each([[50013, 403], [50001, 403], [10003, 404]])("one that Discord refuses with %i is in the log once without its name, and comes again only at a change", async (code, status) => {
  const it = await named();
  it.discord.refuse = ({ method }) => (method === "PATCH" ? { status, code } : undefined);
  await it.news(playing(1), 30 * MINUTE);
  expect(it.names()).toHaveLength(1);
  await it.news(playing(2), MINUTE);
  const log = [`The bot could not rename a status channel, it tries again later (DiscordAPIError, code ${code}, status ${status}, method PATCH).`];
  expect([it.names().length, count(it.log)]).toEqual([2, log]);
  it.discord.refuse = () => undefined;
  await it.news(playing(3), 11 * MINUTE);
  expect([it.nameThere(), count(it.log)]).toEqual(["🟢 survival: 3/20", log]);
  it.discord.refuse = ({ method }) => (method === "PATCH" ? { status, code } : undefined);
  await it.news(playing(4), 11 * MINUTE);
  expect(count(it.log)).toEqual([...log, ...log]);
});

test("without an answer it asks again after a minute, also when the old name is right again by then", async () => {
  const it = await named(playing(1));
  // Discord did it all the same.
  it.discord.refuse = ({ path, body }) => {
    Object.assign(it.discord.channelsOf(ONE).find(({ id }) => path.endsWith(id))!, { name: body!.name });
    return "cut";
  };
  await it.news(OFFLINE);
  it.discord.refuse = () => undefined;
  await it.news(playing(1), MINUTE - 10_000);
  expect(it.names()).toEqual(["🔴 survival: offline"]);
  await it.drift(20_000, 1000);
  expect([it.nameThere(), count(it.log).length]).toEqual(["🟢 survival: 1/20", 1]);
});

test("it renames only what is stored as a voice channel of that Discord server", async () => {
  const it = await started(playing(1));
  const ids = [it.discord.add(ONE, "general-2", 0), it.discord.add(TWO, "Voice", 2)].map(({ id }) => id);
  it.discord.add(ONE, "🔴 survival: offline", 2);
  it.discord.refuse = ({ method }) => (method === "POST" ? { status: 403, code: 50013 } : undefined);
  for (const id of ids) {
    it.stored.clear();
    it.stored.set(id, { guild: ONE, server: "survival", kind: "status", application: APP });
    it.send();
    await it.settled();
  }
  expect(renamed(it)).toEqual([]);
});

test("one that is not wanted is left alone and forgotten, and compared again when it is back", async () => {
  const it = await named(playing(1));
  const id = it.idOf("status");
  await it.news(playing(2));
  await it.news(playing(3));
  it.discord.refuse = ({ method }) => (method === "DELETE" ? { status: 403, code: 50013 } : undefined);
  await it.news(only({ status: false }), 11 * MINUTE);
  expect(it.names()).toEqual(["🟢 survival: 2/20"]);
  await it.heard(() => it.discord.send("CHANNEL_UPDATE", { ...Object.assign(it.discord.channelsOf(ONE).at(-1)!, { name: "Party" }), guild_id: ONE }));
  await it.news(playing(2));
  expect([it.names().slice(1), it.nameThere(id)]).toEqual([["🟢 survival: 2/20"], "🟢 survival: 2/20"]);
});

test("slow answers never send two at once or an old name last", async () => {
  const it = await named();
  it.discord.slowAnswer = 30_000;
  await it.news(playing(1), 5000);
  await it.news(OFFLINE, 5000);
  await it.news(playing(7), 5000);
  await it.news(playing(9), 5000);
  expect(it.names()).toHaveLength(1);
  await it.drift(11 * MINUTE, 5000);
  expect(it.names()).toEqual(["🟢 survival: 1/20", "🟢 survival: 9/20"]);
});

const FIXED = "🟠 survival: maintenance";
test.each<[string, Partial<Server>, string]>([
  ["online with players", { state: "online", players: 5 }, "🟢 survival: 5/20"],
  ["online, and nobody knows how many play", { state: "online" }, "🟢 survival: online"],
  ["offline", { state: "offline", players: 0 }, "🔴 survival: offline"],
  ["crashed", { state: "crashed", players: 0 }, "🔴 survival: offline"],
  ["starting", { state: "starting" }, "🔴 survival: offline"],
  ["stopping", { state: "stopping", players: 5 }, "🔴 survival: offline"],
])("maintenance of a server that is %s shows at once, and when it is over what is true then", async (_, now, after) => {
  const it = await named(only(now));
  await it.news(only({ ...now, maintenance: true }));
  await it.becomes(it.names, [FIXED], LOOK);
  await it.news(only(now));
  await it.becomes(it.names, [FIXED, after], LOOK);
  expect(it.nameThere()).toBe(after);
});

test("a start, a stop, a crash and who plays change nothing in the name during maintenance, and neither does a restart of the bot", async () => {
  const it = await named(playing(5));
  await it.news(only({ state: "online", players: 5, maintenance: true }));
  await it.becomes(it.names, [FIXED], LOOK);
  for (const now of [{ state: "online", players: 2 }, { state: "online" }, { state: "stopping" }, { state: "offline", players: 0 }, { state: "starting" }, { state: "crashed", players: 0 }, { state: "online", players: 1 }] as const) await it.news(only({ ...now, maintenance: true }), 11 * MINUTE);
  await it.restart();
  await it.drift(11 * MINUTE, 5000);
  expect([it.names(), it.nameThere()]).toEqual([[FIXED], FIXED]);
});

test("maintenance takes the call that is kept free for it, never the one for the number, also after a colon in the server's name", async () => {
  const lobby = (players: number, maintenance = false) => only({ state: "online", players, maintenance, name: "Lobby: West" });
  const it = await named(lobby(1));
  await it.news(lobby(2));
  await it.becomes(it.names, ["🟢 Lobby: West: 2/20"], LOOK);
  // The number has had its turn, so a new one would wait.
  await it.news(lobby(3, true));
  await it.becomes(it.names, ["🟢 Lobby: West: 2/20", "🟠 Lobby: West: maintenance"], LOOK);
  await it.drift(11 * MINUTE, 5000);
  await it.news(lobby(3, true));
  await it.news(lobby(3));
  await it.news(lobby(3, true));
  await it.becomes(() => it.names().slice(2), ["🟢 Lobby: West: 3/20", "🟠 Lobby: West: maintenance"], LOOK);
});

test("on, off and on again: the third waits for Discord, and then only the newest is sent", async () => {
  const on = (players: number) => only({ state: "online", players, maintenance: true });
  const it = await named(playing(1));
  await it.news(on(1), MINUTE);
  await it.news(playing(1), MINUTE);
  await it.news(on(1), MINUTE);
  await it.news(playing(7), MINUTE);
  await it.news(on(7), 5 * MINUTE);
  expect(it.names()).toEqual([FIXED, "🟢 survival: 1/20"]);
  await it.becomes(it.names, [FIXED, "🟢 survival: 1/20", FIXED], 2 * MINUTE);
});

test("maintenance that Discord never answered is taken back too while the server starts", async () => {
  const it = await named();
  it.discord.refuse = ({ path, body }) => {
    const channel = it.discord.channelsOf(ONE).find(({ id }) => path.endsWith(id))!;
    it.discord.send("CHANNEL_UPDATE", { ...Object.assign(channel, { name: body!.name }), guild_id: ONE });
    return "cut";
  };
  await it.news(only({ state: "offline", maintenance: true }));
  await it.becomes(it.names, [FIXED], LOOK);
  it.discord.refuse = () => undefined;
  await it.news(only({ state: "starting" }));
  await it.becomes(it.nameThere, "🔴 survival: offline", 2 * MINUTE);
});

test("nobody knew who plays since before maintenance: a number that never went away does not stay another minute", async () => {
  const it = await named(playing(5));
  await it.news(OFFLINE);
  await it.news(playing(5));
  const both = ["🔴 survival: offline", "🟢 survival: 5/20"];
  await it.becomes(it.names, both, LOOK);
  // Both calls are used up, so Discord never shows this maintenance.
  await it.news(only({ state: "online", maintenance: true }), 9 * MINUTE + 50_000);
  await it.news(playing(null));
  expect(it.names()).toEqual(both);
  await it.becomes(it.names, [...both, "🟢 survival: online"], 30_000);
});

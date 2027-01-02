import { DefaultRestOptions } from "discord.js";
import { expect, onTestFinished, test, vi } from "vitest";
import type { PlayerMessage, Wanted } from "../../shared/bot.ts";
import { until } from "../../shared/testTime.ts";
import type { Kept } from "./channels.ts";
import { createDiscord } from "./discord.ts";
import { testDiscord, testGuild, testId } from "./testDiscord.ts";
import { stopTime } from "./testTime.ts";

const [TOKEN, OTHER] = ["one", "two"].map((name) => `made-up-${name}.of-the.bot-token`);
const NOW = 1_800_000_000_000;
const person = (n: number) => testId(10_000 * n);
const message = (n: number, more: Partial<PlayerMessage> = {}): PlayerMessage => ({ id: n, discordId: person(n), server: "Survival", player: "Mossfox", accepted: true, language: "en", askAgain: null, maintenance: false, ...more });

/** The real discord.js at a made up Discord, and a backend with messages that go once the bot told. */
async function started(messages: PlayerMessage[] = []) {
  const time = stopTime();
  vi.setSystemTime(NOW);
  const discord = await testDiscord();
  discord.bots.set(TOKEN, [testGuild(1)]).set(OTHER, [testGuild(1)]);
  const log: string[] = [];
  for (const name of ["log", "error", "warn"] as const) vi.spyOn(console, name).mockImplementation((...all) => void log.push(all.join(" ")));
  let token: string | null = TOKEN;
  let tokenSetAt = 1;
  const it = { messages, isOpen: true, told: [] as number[] };
  let open = 0;
  const makeRequest: typeof DefaultRestOptions.makeRequest = (...call) => {
    open++;
    return DefaultRestOptions.makeRequest(...call).finally(() => open--);
  };
  const told = async (id: number): Promise<Kept> => {
    if (!it.isOpen) return "lost";
    it.told.push(id);
    it.messages = it.messages.filter((one) => one.id !== id);
    want();
    return "kept";
  };
  const bot = createDiscord({ tell: () => {}, keep: async (): Promise<Kept> => "kept", link: async () => null, told, isOpen: () => it.isOpen }, { rest: { ...discord.options.rest, makeRequest } });
  /** What a stream says, also right after it opened. */
  const want = (next = it.messages) => {
    it.messages = next;
    const wanted: Wanted = { token, tokenSetAt: token === null ? null : tokenSetAt, channels: [], remove: [], own: [], whitelist: [], states: [], messages: it.messages };
    bot.want(wanted, false);
  };
  onTestFinished(async () => {
    const closed = bot.close();
    discord.close();
    await time.pass(2000);
    await closed;
  });
  /** So many seconds, in steps with room for the network. */
  const seconds = async (count: number, step = 1) => {
    for (let n = 0; n < count; n += step) {
      await time.pass(1000 * step);
      await until(() => open === 0);
    }
  };
  want();
  await time.becomes(discord.online, [TOKEN]);
  await seconds(1);
  return {
    ...time, discord, it, log, want, seconds,
    setToken(next: string | null) {
      token = next;
      tokenSetAt++;
      want();
    },
    got: () => discord.direct.map(({ to, content }) => [Number(BigInt(to) - 10n ** 17n) / 10_000, content]),
    who: () => discord.direct.map(({ to }) => Number(BigInt(to) - 10n ** 17n) / 10_000),
  };
}

test("each player gets one message in their language, one after the other, and nothing in it is formatted, pings or shows a preview", async () => {
  const { discord, it, got, seconds, log, want } = await started();
  const times: number[] = [];
  discord.refuseDirect = (_, what) => void (what === "open" && times.push(Date.now()));
  want([
    message(1, { player: "_Moss_", server: "Sur*vi*val @everyone" }),
    message(2, { language: "de" }),
    message(3, { accepted: false, askAgain: NOW + 3_600_000 }),
    message(4, { accepted: false, askAgain: NOW + 3_600_000, language: "de" }),
    message(5, { accepted: false }),
    message(6, { accepted: false, language: "de" }),
    // The bot was away for so long.
    message(7, { accepted: false, askAgain: NOW - 1 }),
    message(8, { maintenance: true }),
    message(9, { maintenance: true, language: "de" }),
  ]);
  await seconds(10);
  expect(times.slice(1).every((time, n) => time - times[n] >= 1000)).toBe(true);
  expect(got()).toEqual([
    [1, "**\\_Moss\\_** is on the whitelist of **Sur\\*vi\\*val \\@everyone** now. You can join."],
    [2, "**Mossfox** steht jetzt auf der Whitelist von **Survival**. Du kannst mitspielen."],
    [3, "Your request for **Survival** was declined. You can ask again after <t:1800003600:f>."],
    [4, "Deine Anfrage bei **Survival** wurde abgelehnt. Du kannst ab <t:1800003600:f> wieder anfragen."],
    [5, "Your request for **Survival** was declined. You can ask again with /whitelist."],
    [6, "Deine Anfrage bei **Survival** wurde abgelehnt. Du kannst mit /whitelist wieder anfragen."],
    [7, "Your request for **Survival** was declined. You can ask again with /whitelist."],
    [8, "**Mossfox** is on the whitelist of **Survival** now. The server is under maintenance, so you can join once that is over."],
    [9, "**Mossfox** steht jetzt auf der Whitelist von **Survival**. Der Server wird gerade noch gewartet, danach kannst du mitspielen."],
  ]);
  expect(new Set(discord.direct.map(({ allowed_mentions, flags }) => JSON.stringify([allowed_mentions, flags])))).toEqual(new Set(['[{"parse":[]},4]']));
  expect([it.told, discord.directCalls.length]).toEqual([[1, 2, 3, 4, 5, 6, 7, 8, 9], 18]);
  expect(log).toHaveLength(1);
});

test("who blocks messages, shares no Discord server or is gone gets none and no second try, without a word in the log", async () => {
  const { discord, it, who, seconds, log, want } = await started();
  const codes = new Map([[person(1), ["send", 403, 50007]], [person(2), ["send", 403, 50278]], [person(3), ["open", 400, 10013]], [person(4), ["open", 403, 50007]]] as const);
  discord.refuseDirect = (to, what) => {
    const [when, status, code] = codes.get(to) ?? [];
    return when === what ? { status: status!, code: code! } : undefined;
  };
  it.messages = [1, 2, 3, 4, 5].map((n) => message(n));
  const before = log.length;
  want();
  await seconds(20);
  expect([it.told, who(), discord.directCalls.length, log.length]).toEqual([[1, 2, 3, 4, 5], [5], 8, before]);
});

test("an outage, no answer or a limit for one person holds up nobody else, and each gets it later, once", async () => {
  const { discord, it, who, seconds, log, want } = await started();
  const problems = new Map<string, ReturnType<typeof discord.refuseDirect>[]>([
    [person(1), [{ status: 500, code: 0 }, { status: 502, code: 0 }]],
    [person(2), ["cut"]],
    // It went out, and its nonce says so.
    [person(3), ["cut after"]],
    [person(4), [{ status: 429, code: 0, retryAfter: 30 }]],
  ]);
  discord.refuseDirect = (to, what) => (what === "send" ? problems.get(to)?.shift() : undefined);
  want([1, 2, 3, 4, 5].map((n) => message(n)));
  await seconds(5);
  expect([who(), it.told]).toEqual([[3, 5], [5]]);
  await seconds(20);
  expect([who().sort(), [...it.told].sort()]).toEqual([[1, 2, 3, 5], [1, 2, 3, 5]]);
  await seconds(20);
  expect([who().sort(), it.messages]).toEqual([[1, 2, 3, 4, 5], []]);
  await seconds(60);
  expect(who()).toHaveLength(5);
  expect(log.slice(1).every((line) => /^The bot could not tell a player what became of their request \([\w, ]+\)\.$/.test(line))).toBe(true);
  expect(log.slice(1).length).toBeGreaterThan(0);
});

test("a call that Discord never answers holds up the next person for 15 seconds at most, and what went out goes out once", async () => {
  const { discord, it, who, becomes, want } = await started();
  let hangs = 1;
  discord.refuseDirect = (to, what) => (to === person(1) && what === "send" && hangs-- > 0 ? "hang after" : undefined);
  const start = Date.now();
  want([1, 2].map((n) => message(n)));
  await becomes(who, [1, 2], 19_000);
  expect(Date.now() - start).toBeLessThan(20_000);
  await becomes(() => it.told, [2, 1], 30_000);
  expect([who(), discord.directCalls.filter((call) => call === `send ${person(1)}`).length]).toEqual([[1, 2], 2]);
});

test("three whose calls are never answered each cost the next person 15 seconds once, not again and again", async () => {
  const { discord, who, becomes, want } = await started();
  discord.refuseDirect = (to) => (to === person(4) ? undefined : "hang after");
  const start = Date.now();
  want([1, 2, 3, 4].map((n) => message(n)));
  await becomes(() => who().includes(4), true, 60_000);
  expect(Date.now() - start).toBeLessThan(55_000);
});

test.each([[40003, 400, "that the bot opens too many"], [0, 401, "once that it does not know the token"]])("when Discord says with code %i and status %i %s, nobody is tried for ten minutes", async (code, status) => {
  const { discord, who, seconds, want } = await started();
  let refusals = 1;
  discord.refuseDirect = () => (refusals-- > 0 ? { status, code } : undefined);
  want([1, 2].map((n) => message(n)));
  await seconds(500, 20);
  expect([who(), discord.directCalls.length]).toEqual([[], 1]);
  // The stream says it again meanwhile.
  want([1, 2, 3].map((n) => message(n)));
  await seconds(50, 10);
  expect(discord.directCalls).toHaveLength(1);
  await seconds(60);
  expect(who().sort()).toEqual([1, 2, 3]);
});

test.each([40004, 40006, 40062, 130000, 20026, 340002])("code %i is about the bot or Discord itself: nobody else is tried and nothing is given up", async (code) => {
  const { discord, it, seconds, want } = await started();
  discord.refuseDirect = () => ({ status: 403, code });
  want([1, 2].map((n) => message(n)));
  await seconds(60, 10);
  expect([it.told, discord.directCalls.length]).toEqual([[], 1]);
});

test("should such a code only ever come for one person, the others get theirs after the wait", async () => {
  const { discord, who, seconds, want } = await started();
  discord.refuseDirect = (to) => (to === person(1) ? { status: 403, code: 340002 } : undefined);
  want([1, 2, 3].map((n) => message(n)));
  await seconds(620, 20);
  expect(who()).toEqual([2, 3]);
});

test("an answer nobody expected is in the log once and never tried again", async () => {
  const { discord, it, who, seconds, log, want } = await started();
  discord.refuseDirect = (to) => (to === person(3) ? undefined : { status: 400, code: 50035 });
  want([1, 2, 3].map((n) => message(n)));
  await seconds(30);
  expect([who(), it.told, discord.directCalls.length, log.length]).toEqual([[3], [1, 2, 3], 4, 2]);
  expect(log[1]).toBe("The bot could not tell a player what became of their request (DiscordAPIError, code 50035, status 400, method POST).");
});

test("when the backend is away right after one went out, it is told later and never sent again, and nobody else gets theirs before", async () => {
  const { discord, it, who, seconds, want } = await started();
  it.isOpen = false;
  want([message(1)]);
  await seconds(5);
  // Who knows whether that is still true.
  expect(discord.directCalls).toEqual([]);
  it.isOpen = true;
  discord.refuseDirect = (_, what) => void (what === "send" && (it.isOpen = false));
  want([1, 2].map((n) => message(n)));
  await seconds(60);
  expect([who(), it.told]).toEqual([[1], []]);
  discord.refuseDirect = () => undefined;
  it.isOpen = true;
  // Also while the backend does not name it: the player was taken off the list and can be back in a moment.
  want([message(2)]);
  await seconds(10);
  expect([who(), it.told, discord.directCalls.filter((call) => call.startsWith("send")).length]).toEqual([[1, 2], [1, 2], 2]);
});

test("what is not true any more once the way to them is open does not go out", async () => {
  const { discord, it, who, seconds, want } = await started();
  discord.refuseDirect = (to, what) => void (what === "open" && to === person(1) && want([message(2)]));
  want([message(1), message(2)]);
  await seconds(10);
  expect([who(), it.told, discord.directCalls]).toEqual([[2], [2], [`open ${person(1)}`, `open ${person(2)}`, `send ${person(2)}`]]);
});

test("maintenance that ends or begins while the way to them opens: the text says what is true then", async () => {
  const { discord, got, want, becomes } = await started();
  const news = [[message(1), message(2)], [message(2, { maintenance: true })]];
  discord.refuseDirect = (_, what) => void (what === "open" && want(news.shift()));
  want([message(1, { maintenance: true })]);
  await becomes(() => got().map(([n, text]) => [n, /maintenance/.test(String(text))]), [[1, false], [2, true]], 10_000);
});

test("logged out nothing goes out, and the next login sends what is open, also as another application", async () => {
  const { discord, who, seconds, want, setToken, becomes } = await started();
  setToken(null);
  await becomes(discord.online, []);
  want([message(1)]);
  await seconds(30);
  expect(discord.directCalls).toEqual([]);
  discord.applications.set(OTHER, testId(7));
  // Logged out in the middle: the second call is not made.
  discord.refuseDirect = () => void setToken(null);
  setToken(OTHER);
  await becomes(() => discord.directCalls.length, 1, 5000);
  await seconds(5);
  expect([who(), discord.directCalls.length]).toEqual([[], 1]);
  discord.refuseDirect = () => undefined;
  setToken(OTHER);
  await becomes(who, [1], 5000);
  await seconds(5);
  expect(who()).toEqual([1]);
});

test("what Discord said about the bot of one application does not hold up that of another", async () => {
  const { discord, who, seconds, want, setToken, becomes } = await started();
  discord.applications.set(OTHER, testId(7));
  discord.refuseDirect = (to) => (to === person(1) ? { status: 429, code: 0, retryAfter: 1000 } : { status: 400, code: 40003 });
  want([1, 2].map((n) => message(n)));
  await seconds(5);
  discord.refuseDirect = () => undefined;
  // Only a new token of the same one.
  setToken(TOKEN);
  await seconds(10);
  expect([discord.online(), discord.directCalls.length]).toEqual([[TOKEN], 2]);
  setToken(OTHER);
  await becomes(who, [1, 2], 10_000);
});

test("a token that Discord did not know holds up nobody once there is another one of the same application", async () => {
  const { discord, who, seconds, want, setToken, becomes } = await started();
  discord.refuseDirect = () => ({ status: 401, code: 0 });
  want([1, 2].map((n) => message(n)));
  await seconds(5);
  expect([who(), discord.directCalls.length]).toEqual([[], 1]);
  discord.refuseDirect = () => undefined;
  setToken(OTHER);
  await becomes(who, [1, 2], 10_000);
});

test("neither the log nor an error ever has the person, the player, the text or the token", async () => {
  const { discord, seconds, want, log } = await started();
  const answers = [{ status: 500, code: 0 }, "cut", { status: 400, code: 50035 }, { status: 403, code: 40333 }, { status: 401, code: 0 }] as const;
  let n = 0;
  discord.refuseDirect = () => answers[n++ % answers.length];
  want([1, 2, 3, 4, 5].map((n) => message(n)));
  await seconds(10);
  await seconds(700, 20);
  expect(log.length).toBeGreaterThan(3);
  expect(log.join("\n")).not.toMatch(/Mossfox|Survival|whitelist|made-up|\d{17}/);
});

test("what comes while the connection to Discord is lost goes out once it is back", async () => {
  const { discord, who, seconds, want, becomes } = await started();
  discord.slowHello = 3000;
  discord.drop(4000);
  await becomes(discord.online, []);
  await seconds(1);
  want([message(1)]);
  await seconds(1);
  expect(discord.directCalls).toEqual([]);
  await becomes(who, [1], 10_000);
});

import { DefaultRestOptions } from "discord.js";
import { expect, onTestFinished, test, vi } from "vitest";
import { LINK_REFUSALS, type LinkRefusal, type LinkWish, type MadeLink, type Wanted } from "../../shared/bot.ts";
import { until } from "../../shared/testTime.ts";
import type { Kept } from "./channels.ts";
import { COMMAND } from "./command.ts";
import { createDiscord } from "./discord.ts";
import { testDiscord, testGuild, testId, type Use } from "./testDiscord.ts";
import { stopTime } from "./testTime.ts";

const TOKEN = "made-up-one.of-the.bot-token";
const [ONE, TWO] = [testId(1000), testId(2000)];
/** In ms: more than the bot gathers changes for. */
const LOOK = 3000;
const NOW = 1_800_000_000_000;
const ANNA = { id: testId(501), username: "anna_x" };
const BEN = { id: testId(502), username: "ben", locale: "de" };
const at = (guild: string, ...names: string[]): Wanted["whitelist"][number] => ({ guild, servers: names.map((name) => ({ id: name.toLowerCase(), name })) });

/** The real discord.js at a made up Discord, and a backend that makes a link of every wish. */
async function started(whitelist: Wanted["whitelist"] = [at(ONE, "Survival")]) {
  const time = stopTime();
  vi.setSystemTime(NOW);
  const discord = await testDiscord();
  discord.bots.set(TOKEN, [testGuild(1), testGuild(2)]);
  const log: string[] = [];
  for (const name of ["log", "error", "warn"] as const) vi.spyOn(console, name).mockImplementation((...all) => void log.push(all.join(" ")));
  const wishes: LinkWish[] = [];
  const it = {
    link: async (wish: LinkWish): Promise<MadeLink | LinkRefusal | null> => ({ address: `https://specula.example.org/join/a-secret-${wish.discordId}-${wish.server}`, server: wish.server, until: Date.now() + 300_000 }),
  };
  /** Calls to Discord that have no answer yet. */
  let open = 0;
  const makeRequest: typeof DefaultRestOptions.makeRequest = (...call) => {
    open++;
    return DefaultRestOptions.makeRequest(...call).finally(() => open--);
  };
  const make = () => createDiscord({ tell: () => {}, keep: async (): Promise<Kept> => "kept", link: (wish) => (wishes.push(wish), it.link(wish)) }, { rest: { ...discord.options.rest, makeRequest } });
  let bot = make();
  let tokenSetAt = 1;
  onTestFinished(async () => {
    const closed = bot.close();
    discord.close();
    await closed;
  });
  const want = (whitelist: Wanted["whitelist"], more: Partial<Wanted> = {}) => bot.want({ token: TOKEN, tokenSetAt, channels: [], remove: [], own: [], whitelist, states: [], ...more }, true);
  const settled = async () => {
    for (let before = -1; open || before !== discord.commandCalls.length; ) {
      before = discord.commandCalls.length;
      await time.pass(LOOK);
    }
  };
  const seen = async (use: Use) => {
    await time.becomes(() => use.message !== null && use.message !== "thinking", true, LOOK);
    if (!use.message || use.message === "thinking") throw new Error("No answer");
    return use.message;
  };
  want(whitelist);
  await time.becomes(discord.online, [TOKEN]);
  await settled();
  return Object.assign(it, time, {
    discord, log, wishes, want, settled, seen,
    writes: () => discord.commandCalls.filter((call) => !call.startsWith("GET")),
    names: () => [ONE, TWO].map((guild) => discord.commandsOf(guild).map(({ name }) => name)),
    text: async (use: Use) => (await seen(use)).content,
    logged: () => log.filter((line) => !line.startsWith("Online in Discord")),
    async restart(whitelist: Wanted["whitelist"]) {
      await bot.close();
      discord.commandCalls.length = 0;
      bot = make();
      tokenSetAt++;
      want(whitelist);
      await time.becomes(discord.online, [TOKEN]);
      await settled();
    },
  });
}

test("/whitelist is there only where it works, for everyone and in both languages", async () => {
  const it = await started();
  expect(it.names()).toEqual([["whitelist"], []]);
  expect(it.discord.commandsOf(ONE)[0]).toMatchObject({ type: 1, description: COMMAND.description, description_localizations: COMMAND.description_localizations, default_member_permissions: null });
  expect(it.discord.intents).toEqual([1]);
  // Another Minecraft server there is no reason to write.
  it.want([at(ONE, "Survival", "Creative"), at(TWO, "Sky")]);
  await it.settled();
  expect([it.names(), it.writes()]).toEqual([[["whitelist"], ["whitelist"]], [`POST ${ONE}`, `POST ${TWO}`]]);
  it.want([at(TWO, "Sky")]);
  await it.settled();
  expect([it.names(), it.writes().slice(2)]).toEqual([[[], ["whitelist"]], [`DELETE ${ONE}`]]);
  expect(it.logged()).toEqual([]);
});

test("a new start writes nothing that is there already, and repairs what is different", async () => {
  const it = await started([at(ONE, "Survival"), at(TWO, "Sky")]);
  await it.restart([at(ONE, "Survival"), at(TWO, "Sky")]);
  expect(it.discord.commandCalls.sort()).toEqual([`GET ${ONE}`, `GET ${TWO}`]);
  it.discord.commandsOf(ONE)[0].description = "An older text";
  it.discord.commandsOf(TWO)[0].description_localizations = null;
  await it.restart([at(ONE, "Survival"), at(TWO, "Sky")]);
  expect(it.writes().sort()).toEqual([`POST ${ONE}`, `POST ${TWO}`]);
  expect(it.discord.commandsOf(ONE)).toMatchObject([{ description: COMMAND.description }]);
  // Switched off while the bot was away.
  await it.restart([]);
  expect([it.names(), it.writes().sort()]).toEqual([[[], []], [`DELETE ${ONE}`, `DELETE ${TWO}`]]);
});

test("other commands and those of another application stay", async () => {
  const it = await started([]);
  const other = { id: testId(77), type: 1, description: "Not ours", default_member_permissions: null };
  it.discord.commands.set(`${testId(8)} ${ONE}`, [{ ...other, name: "play" }, { ...other, id: testId(78), name: "whitelist", type: 3 }]).set(`${testId(7)} ${ONE}`, [{ ...other, name: "whitelist" }]);
  await it.restart([at(ONE, "Survival")]);
  await it.restart([]);
  expect([it.discord.commandsOf(ONE).map(({ id }) => id), it.discord.commandsOf(ONE, testId(7)).length]).toEqual([[77, 78].map(testId), 1]);
});

test("a Discord server that refuses is told once, holds up nobody and is tried again at the next change", async () => {
  const it = await started([]);
  it.discord.closed.add(ONE);
  await it.restart([at(ONE, "Survival"), at(TWO, "Sky")]);
  expect(it.names()).toEqual([[], ["whitelist"]]);
  await it.drift(600_000, 5000);
  expect(it.discord.commandCalls.filter((call) => call.endsWith(ONE))).toHaveLength(1);
  it.want([at(ONE, "Survival")]);
  await it.settled();
  const refused = "The bot could not add or take away /whitelist in a Discord server, it tries again later (DiscordAPIError, code 50001, status 403, method GET).";
  expect([it.names(), it.logged()]).toEqual([[[], []], [refused]]);
  it.discord.closed.clear();
  it.want([at(ONE, "Survival"), at(TWO, "Sky")]);
  await it.settled();
  expect(it.names()).toEqual([["whitelist"], ["whitelist"]]);
});

test("a Discord server that lets it add no commands and needs none is no problem", async () => {
  const it = await started([]);
  it.discord.closed.add(ONE);
  await it.restart([]);
  expect(it.logged()).toEqual([]);
});

test("after a limit of Discord it goes on by itself, and not before", async () => {
  const it = await started([]);
  it.discord.refuseCommand = ({ method }) => (method === "POST" ? { status: 429, code: 0, retryAfter: 60 } : undefined);
  it.want([at(ONE, "Survival")]);
  await it.settled();
  it.discord.refuseCommand = () => undefined;
  await it.pass(40_000);
  expect([it.names()[0], it.writes()]).toEqual([[], [`POST ${ONE}`]]);
  await it.becomes(() => it.names()[0], ["whitelist"], 30_000);
  expect(it.logged()).toEqual([]);
});

test("the limit of a whole day is told, and it asks at most every hour", async () => {
  const it = await started([]);
  it.discord.refuseCommand = ({ method }) => (method === "POST" ? { status: 429, code: 30034, retryAfter: 80_000 } : undefined);
  it.want([at(ONE, "Survival")]);
  await it.settled();
  await it.drift(3 * 3_600_000, 60_000);
  expect(it.discord.commandCalls.filter((call) => call === `GET ${ONE}`).length).toBeLessThanOrEqual(5);
  expect(it.logged()).toEqual(["Discord lets the bot add no more /whitelist for hours, it tries again later (Error, method POST)."]);
});

test("a Discord server that invites the bot again gets the command again", async () => {
  const it = await started();
  const guild = it.discord.bots.get(TOKEN)![0];
  it.discord.send("GUILD_DELETE", { id: ONE });
  it.discord.commands.clear();
  await it.settled();
  it.discord.send("GUILD_CREATE", guild);
  await it.becomes(it.names, [["whitelist"], []], LOOK);
  // Also during a call, whose answer tells of the time before.
  it.want([]);
  await it.settled();
  it.discord.slowAnswer = 5000;
  it.want([at(ONE, "Survival")]);
  await it.becomes(() => it.names()[0], ["whitelist"], 2 * LOOK);
  it.discord.send("GUILD_DELETE", { id: ONE });
  it.discord.commands.clear();
  it.discord.send("GUILD_CREATE", guild);
  await it.pass(0);
  it.discord.slowAnswer = 0;
  await it.settled();
  expect(it.names()).toEqual([["whitelist"], []]);
});

test("a Discord server that invited the bot again while it was away gets the command again", async () => {
  const it = await started();
  it.discord.commands.clear();
  it.discord.commandCalls.length = 0;
  // So a new session comes, and Discord does not tell what happened meanwhile.
  it.discord.drop(4007);
  await it.becomes(it.names, [["whitelist"], []], 20_000);
  await it.settled();
  expect(it.discord.commandCalls.sort()).toEqual([`GET ${ONE}`, `GET ${TWO}`, `POST ${ONE}`]);
});

test.each([["POST", [], [at(ONE, "Survival")]], ["DELETE", [at(ONE, "Survival")], []]])("after a %s whose answer got lost the way back asks Discord again", async (lost, before, after) => {
  const it = await started(before);
  const names = it.names();
  it.discord.refuseCommand = ({ method }) => (method === lost ? "cut" : undefined);
  it.want(after);
  await it.settled();
  // Discord did it.
  expect(it.names()).not.toEqual(names);
  it.discord.refuseCommand = () => undefined;
  it.want(before);
  await it.settled();
  expect(it.names()).toEqual(names);
});

test("one Minecraft server: the link, private from the first answer on, with its end and without a preview", async () => {
  const it = await started();
  let give = (_: MadeLink) => {};
  it.link = () => new Promise((resolve) => (give = resolve));
  const use = it.discord.use(ONE, ANNA);
  await until(() => it.wishes.length);
  expect([use.private, use.message]).toEqual([true, "thinking"]);
  // Longer than Discord waits for the first answer.
  await it.pass(8000);
  give({ address: "http://localhost:5880/join/a-secret", server: "Survival", until: NOW + 300_000 });
  const { content, allowed_mentions } = await it.seen(use);
  expect(content).toBe("Here you can ask to join **Survival**:\n<http://localhost:5880/join/a-secret>\n\nThe link works once, until <t:1800000300:t> (<t:1800000300:R>). It is only for you, so do not pass it on.");
  expect(allowed_mentions).toEqual({ parse: [] });
  expect(it.wishes).toEqual([{ guild: ONE, server: "survival", discordId: ANNA.id, discordName: "anna_x" }]);
});

test("several Minecraft servers: a private choice first, and each pick has an answer of its own", async () => {
  const it = await started([at(ONE, "Survival", "Creative")]);
  const choice = it.discord.use(ONE, BEN);
  const { content, components } = await it.seen(choice);
  expect([choice.private, content, it.wishes]).toEqual([true, "Auf welchem Minecraft-Server willst du mitspielen?", []]);
  expect(components![0].components[0].options.map(({ label, value }) => [label, value])).toEqual([["Creative", "creative"], ["Survival", "survival"]]);
  // Long after the key of the first answer is over.
  await it.drift(1_200_000, 10_000);
  const picks = ["survival", "survival"].map((value) => it.discord.use(ONE, BEN, value));
  for (const pick of picks) {
    expect(await it.text(pick)).toMatch(/^Hier kannst du bei \*\*survival\*\* anfragen:\n<https:\S+-survival>\n\n/);
    expect(pick.private).toBe(true);
  }
  expect(it.wishes).toHaveLength(2);
});

test("a picked value counts only while it is on the list of that Discord server", async () => {
  const it = await started([at(ONE, "Survival", "Creative"), at(TWO, "Sky")]);
  const gone = "You cannot ask to join this Minecraft server from here any more. Type /whitelist again.";
  for (const value of ["sky", "__proto__", "nothing"]) expect(await it.text(it.discord.use(ONE, ANNA, value))).toBe(gone);
  it.want([at(ONE, "Creative"), at(TWO, "Sky")]);
  const use = it.discord.use(ONE, ANNA, "survival");
  expect([await it.text(use), use.private, it.wishes]).toEqual([gone, true, []]);
  // What belongs to another program of the same application.
  const other = it.discord.use(ONE, ANNA, "creative", "other");
  await it.pass(LOOK);
  expect(other.message).toBeNull();
});

test("no more than 25 to choose from, the first by name", async () => {
  const names = Array.from({ length: 30 }, (_, n) => `Server ${String(n).padStart(2, "0")}`);
  const it = await started([at(ONE, ...[...names].reverse())]);
  const { components } = await it.seen(it.discord.use(ONE, ANNA));
  expect(components![0].components[0].options.map(({ label }) => label)).toEqual(names.slice(0, 25));
});

test("many at once: each gets their own link", async () => {
  const it = await started();
  const people = Array.from({ length: 70 }, (_, n) => ({ id: testId(600 + n), username: `person${n}` }));
  const uses = people.map((person) => it.discord.use(ONE, person));
  for (const [n, use] of uses.entries()) expect(await it.text(use)).toContain(`<https://specula.example.org/join/a-secret-${people[n].id}-survival>`);
  expect(it.logged()).toEqual([]);
});

const TEXTS: Record<(typeof LINK_REFUSALS)[number] | "failed", [string, string]> = {
  notTied: ["You cannot ask to join this Minecraft server from here any more. Type /whitelist again.", "Bei diesem Minecraft-Server kannst du von hier aus nicht mehr anfragen. Schreib noch einmal /whitelist."],
  whitelistOff: ["/whitelist is switched off right now. Ask the team if you want to join.", "/whitelist ist gerade ausgeschaltet. Frag das Team, wenn du mitspielen willst."],
  noPublicUrl: ["There is no page yet where you could ask to join. Ask the team instead.", "Es gibt noch keine Seite, auf der du anfragen kannst. Frag stattdessen das Team."],
  shutOut: ["You are banned from **Survival**, so you cannot ask to join it.", "Du bist auf **Survival** gebannt und kannst dort nicht anfragen."],
  requestsFull: ["**Survival** has too many open requests right now. Try again later.", "Bei **Survival** sind gerade zu viele Anfragen offen. Versuch es später noch einmal."],
  declined: ["Your last request for **Survival** was declined. You can ask again <t:SOON:R>.", "Deine letzte Anfrage bei **Survival** wurde abgelehnt. Du kannst <t:SOON:R> wieder anfragen."],
  noNamesLeft: ["You tried too many names for **Survival**. You can ask again <t:SOON:R>.", "Du hast für **Survival** zu viele Namen ausprobiert. Anfragen kannst du wieder <t:SOON:R>."],
  failed: ["That did not work. Try again in a few minutes.", "Das hat nicht geklappt. Versuch es in ein paar Minuten noch einmal."],
};
test("every refusal and a backend without an answer have a text in both languages", async () => {
  const it = await started();
  const waits = new Map([["declined", 2 * 86_400_000], ["noNamesLeft", 600_000]]);
  for (const error of [...LINK_REFUSALS, null]) {
    const waitFor = waits.get(error ?? "");
    it.link = async () => error && { error, waitFor };
    for (const [n, person] of [ANNA, BEN].entries()) {
      const text = await it.text(it.discord.use(ONE, person));
      const soon = Number(/<t:(\d+):R>/.exec(text)?.[1] ?? 0);
      expect(text).toBe(TEXTS[error ?? "failed"][n].replace("SOON", String(soon)));
      if (waitFor) expect(Math.abs(soon * 1000 - Date.now() - waitFor)).toBeLessThan(LOOK);
    }
  }
});

test("nothing in a server's name becomes a format, a mention or a link", async () => {
  const it = await started();
  it.link = async () => ({ address: "https://specula.example.org/join/a-secret", server: "*_`~|<@1> @everyone [x](https://example.org) {address}", until: NOW });
  expect(await it.text(it.discord.use(ONE, ANNA))).toContain("join **\\*\\_\\`\\~\\|\\<\\@1\\> \\@everyone \\[x\\]\\(https\\:\\/\\/example\\.org\\) \\{address\\}**:");
});

test("a command that is still shown after it was switched off says so", async () => {
  const it = await started();
  it.discord.refuseCommand = ({ method }) => (method === "DELETE" ? { status: 500, code: 0 } : undefined);
  it.want([]);
  await it.settled();
  const use = it.discord.use(ONE, ANNA);
  expect([await it.text(use), use.private, it.wishes]).toEqual([TEXTS.whitelistOff[0], true, []]);
});

test("an answer that Discord does not take is told once until one goes through, and nothing of it gets into the log", async () => {
  const it = await started();
  for (let n = 0; n < 3; n++) {
    // It came too late.
    it.discord.use(ONE, ANNA).at = NOW - 60_000;
    await until(() => it.logged().length);
    await it.settled();
  }
  expect([it.logged(), it.wishes]).toEqual([["The bot could not answer /whitelist (DiscordAPIError, code 10062, status 404, method POST)."], []]);
  await it.text(it.discord.use(ONE, ANNA));
  await it.settled();
  it.link = async () => {
    it.discord.uses.at(-1)!.message = null;
    return { address: "https://specula.example.org/join/a-secret", server: "Survival", until: NOW };
  };
  it.discord.use(ONE, ANNA);
  await until(() => it.logged().length > 1);
  expect(it.log.join()).not.toMatch(/a-secret|a-key-to-answer|anna_x|100000000000000501/);
});

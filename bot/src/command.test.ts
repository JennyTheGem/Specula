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
  const make = () => createDiscord({ tell: () => {}, keep: async (): Promise<Kept> => "kept", link: (wish) => (wishes.push(wish), it.link(wish)), told: async (): Promise<Kept> => "kept", isOpen: () => true }, { rest: { ...discord.options.rest, makeRequest } });
  let bot = make();
  let tokenSetAt = 1;
  onTestFinished(async () => {
    const closed = bot.close();
    discord.close();
    await closed;
  });
  const want = (whitelist: Wanted["whitelist"], more: Partial<Wanted> = {}) => bot.want({ token: TOKEN, tokenSetAt, channels: [], remove: [], own: [], whitelist, states: [], messages: [], ...more }, true);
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
    /** The same without its times. */
    words: async (use: Use) => (await seen(use)).content.replace(/:\d+/g, ""),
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
  expect(it.discord.commandsOf(ONE)[0]).toMatchObject({ type: 1, description: COMMAND.description, description_localizations: COMMAND.description_localizations, default_member_permissions: null, options: COMMAND.options });
  expect(COMMAND.options).toMatchObject([{ type: 3, name: "name", description: expect.stringContaining("Minecraft name"), description_localizations: { de: expect.stringContaining("Minecraft-Name") } }]);
  expect(COMMAND.options[0]).not.toHaveProperty("required");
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

type Command = ReturnType<Awaited<ReturnType<typeof testDiscord>>["commandsOf"]>[number];
test.each<[string, (command: Command) => void]>([
  ["from before the name", (command) => void delete command.options],
  ["with another text at the name", ({ options }) => void (options![0].description = "An older text")],
  ["without German at the name", ({ options }) => void (options![0].description_localizations = null)],
  ["with a name that is a number", ({ options }) => void (options![0].type = 4)],
  ["with a name that has to be there", ({ options }) => void Object.assign(options![0], { required: true })],
  ["with a name that has a limit", ({ options }) => void Object.assign(options![0], { max_length: 16 })],
  ["with something more to type", ({ options }) => void options!.push({ ...options![0], name: "more" })],
  ["with a German name of its own", (command) => void Object.assign(command, { name_localizations: { de: "liste" } })],
  ["for adults only", (command) => void (command.nsfw = true)],
])("a command %s is replaced once in each Discord server", async (_, change) => {
  const all = [at(ONE, "Survival"), at(TWO, "Sky")];
  const it = await started(all);
  for (const guild of [ONE, TWO]) change(it.discord.commandsOf(guild)[0]);
  await it.restart(all);
  expect(it.writes().sort()).toEqual([`POST ${ONE}`, `POST ${TWO}`]);
  expect([ONE, TWO].map((guild) => it.discord.commandsOf(guild).map(({ options }) => options))).toEqual(Array(2).fill([COMMAND.options]));
  await it.restart(all);
  expect(it.writes()).toEqual([]);
});

test("what Discord adds to a command that is as it should be is no reason to write", async () => {
  const it = await started();
  const [command] = it.discord.commandsOf(ONE);
  Object.assign(command, { name_localizations: null, version: "1", description_localized: "x" });
  Object.assign(command.options![0], { required: false, autocomplete: false, choices: [], name_localizations: null, description_localized: "x" });
  await it.restart([at(ONE, "Survival")]);
  expect(it.writes()).toEqual([]);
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
  expect(it.wishes).toEqual([{ guild: ONE, server: "survival", discordId: ANNA.id, discordName: "anna_x", language: "en" }]);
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
  expect(it.wishes.map(({ language }) => language)).toEqual(["de", "de"]);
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

const NO_NAMES = ["Moss fox", "@a", "@everyone", "<b>x</b>", "ab", "x".repeat(17), "x".repeat(200), "Mossfox\nBen", "Mößfox", "whitelist:Mossfox", "", " "];

test("a name typed after it goes along with the wish, and the answer is the same as without one", async () => {
  const it = await started();
  const without = await it.words(it.discord.use(ONE, ANNA));
  expect(await it.words(it.discord.use(ONE, { ...ANNA, typed: "Mossfox" }))).toBe(without);
  // A phone puts a blank after a word.
  expect(await it.words(it.discord.use(ONE, { ...ANNA, typed: "Mossfox " }))).toBe(without);
  const wish = { guild: ONE, server: "survival", discordId: ANNA.id, discordName: "anna_x", language: "en" };
  expect(it.wishes).toEqual([wish, { ...wish, player: "Mossfox" }, { ...wish, player: "Mossfox" }]);
});

test("what is no Minecraft name still gives the link, without a word about it and without the name", async () => {
  const it = await started();
  const without = await it.words(it.discord.use(ONE, ANNA));
  for (const typed of NO_NAMES) expect([typed, await it.words(it.discord.use(ONE, { ...ANNA, typed }))]).toEqual([typed, without]);
  expect(it.wishes).toHaveLength(NO_NAMES.length + 1);
  for (const wish of it.wishes) expect(wish).toEqual(it.wishes[0]);
  expect(it.logged()).toEqual([]);
});

test("with several servers the name waits in the choice, and only one of the right shape", async () => {
  const it = await started([at(ONE, "Survival", "Creative")]);
  const ask = async (typed?: string) => (await it.seen(it.discord.use(ONE, { ...ANNA, typed }))) as { content: string; components: { components: { custom_id: string }[] }[] };
  const [plain, named] = [await ask(), await ask("Mossfox_16_chars")];
  expect([plain, named].map(({ content }) => content)).toEqual(Array(2).fill("Which Minecraft server do you want to join?"));
  const [{ custom_id }] = named.components[0].components;
  expect([plain.components[0].components[0].custom_id, custom_id]).toEqual(["whitelist", "whitelist:Mossfox_16_chars"]);
  for (const typed of NO_NAMES) expect((await ask(typed)).components[0].components[0].custom_id).toBe("whitelist");
  for (const server of ["survival", "creative"]) await it.text(it.discord.use(ONE, ANNA, server, custom_id));
  expect(it.wishes.map(({ server, player }) => [server, player])).toEqual([["survival", "Mossfox_16_chars"], ["creative", "Mossfox_16_chars"]]);
});

test("a name in a choice that somebody changed is checked again, and the choice of another program stays alone", async () => {
  const it = await started([at(ONE, "Survival", "Creative")]);
  const without = await it.words(it.discord.use(ONE, ANNA, "creative"));
  for (const name of NO_NAMES) expect([name, await it.words(it.discord.use(ONE, ANNA, "creative", `whitelist:${name}`))]).toEqual([name, without]);
  expect(it.wishes).toHaveLength(NO_NAMES.length + 1);
  for (const wish of it.wishes) expect(wish).toEqual(it.wishes[0]);
  const others = ["whitelist2:Mossfox", "other:Mossfox", "whitelistMossfox"].map((id) => it.discord.use(ONE, ANNA, "creative", id));
  await it.pass(LOOK);
  expect(others.map(({ message }) => message)).toEqual([null, null, null]);
});

test("nothing of a name gets into the log when an answer fails", async () => {
  const it = await started();
  it.link = async () => {
    it.discord.uses.at(-1)!.message = null;
    return { address: "https://specula.example.org/join/a-secret", server: "Survival", until: NOW };
  };
  it.discord.use(ONE, { ...ANNA, typed: "Mossfox" });
  await until(() => it.logged().length);
  expect([it.wishes[0].player, /Mossfox/.test(it.log.join())]).toEqual(["Mossfox", false]);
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

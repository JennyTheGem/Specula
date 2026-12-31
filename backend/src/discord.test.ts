import { expect, test } from "vitest";
import type { BotGuild } from "../../shared/bot.ts";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { filledApp } from "./testAccounts.ts";

const id = (n: number) => String(n).padStart(18, "1");
const guild = (n: number): BotGuild => ({ id: id(n), name: `Guild ${n}`, mayBan: true, mayGiveRoles: true, channels: [{ id: id(n + 1), name: `general ${n}`, category: null, open: true }], roles: [{ id: id(n + 2), name: `Player ${n}`, canGive: true, power: false }] });
const AT = "/api/discord";
const FORBIDDEN = [403, { error: "forbidden" }];

/** nora is admin of survival and helper of creative, cora another owner, lotte admin of survival with a given password. The bot is in 10, 20 and 30: survival is tied to 10, creative to 20, a removed server to 30. */
async function filled(given: Parameters<typeof filledApp>[0] = {}) {
  const all = await filledApp(given);
  const { parts, fill, open } = all;
  await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  await fill.account("cora", { coOwner: true });
  await fill.account("lotte", { roles: { survival: "admin" }, ownPassword: false });
  const { db, bot, sessions } = parts;
  const tie = (server: string, value: object | string) => db.prepare("INSERT OR REPLACE INTO settings VALUES (?, 'discord', ?)").run(server, typeof value === "string" ? value : JSON.stringify(value));
  tie("survival", { ...DEFAULT_SERVER_DISCORD, guild: id(10) });
  tie("creative", { ...DEFAULT_SERVER_DISCORD, guild: id(20) });
  tie("old", { ...DEFAULT_SERVER_DISCORD, guild: id(30) });
  const set = (token = "a.bot.token") => sessions.change(() => bot.setToken(token));
  const report = (guilds = [10, 20, 30].map(guild), name = "Specula") => bot.report({ tokenSetAt: bot.seen()!.tokenSetAt, state: "online", name, applicationId: id(9), guilds, away: [] });
  const as = async (name: string) => {
    const page = open();
    if (name) await page.signIn(name);
    return page;
  };
  const read = async (name: string) => (await as(name)).call("GET", AT) as Promise<[number, { guilds: { id: string; servers: string[] }[] }]>;
  return { ...all, tie, set, report, as, read };
}

test("who manages everything gets the bot with all its Discord servers and what is tied to each", async () => {
  const { set, report, read, parts } = await filled();
  set();
  report();
  const [ten, twenty, thirty] = [10, 20, 30].map(guild);
  const all = { tokenSetAt: parts.bot.seen()!.tokenSetAt, state: "offline", name: "Specula", applicationId: id(9), guilds: [{ ...ten, servers: ["survival"] }, { ...twenty, servers: ["creative"] }, { ...thirty, servers: [] }] };
  for (const name of ["adam", "cora", "olivia"]) expect([name, await read(name)]).toEqual([name, [200, all]]);
});

test("the admin of one server gets only its Discord server, and nothing there tells of others", async () => {
  const { set, report, read, tie } = await filled();
  set();
  report();
  const [status, mine] = await read("nora");
  expect([status, mine]).toMatchObject([200, { state: "offline", name: "Specula", guilds: [{ ...guild(10), servers: ["survival"] }] }]);
  expect(JSON.stringify(mine)).not.toMatch(new RegExp(`creative|old|(Guild|general|Player) [23]0|${id(20)}|${id(30)}`));
  // One that both share.
  tie("creative", { ...DEFAULT_SERVER_DISCORD, guild: id(10) });
  expect((await read("nora"))[1].guilds).toEqual([{ ...guild(10), servers: ["survival"] }]);
  expect((await read("adam"))[1].guilds.map(({ servers }) => servers)).toEqual([["survival", "creative"], [], []]);
  tie("survival", DEFAULT_SERVER_DISCORD);
  expect((await read("nora"))[1].guilds).toEqual([]);
});

test("nobody else gets anything", async () => {
  const { set, report, read } = await filled();
  set();
  report();
  expect([await read("mira"), await read("jonas"), await read("lotte"), await read("")]).toEqual([FORBIDDEN, FORBIDDEN, [403, { error: "mustChangePassword" }], [401, { error: "signedOut" }]]);
});

test("without a token it is null", async () => {
  const { as } = await filled();
  for (const name of ["nora", "adam"]) {
    const { statusCode, body } = await (await as(name)).send("GET", AT);
    expect([name, statusCode, body]).toEqual([name, 200, "null"]);
  }
});

test("a broken or older row of settings counts as the settings page shows it", async () => {
  const { set, report, read, tie } = await filled();
  set();
  report();
  tie("survival", "{broken");
  tie("creative", { guild: id(20), whitelist: "maybe" });
  const servers = async () => (await read("adam"))[1].guilds.map(({ servers }) => servers);
  expect(await servers()).toEqual([[], ["creative"], []]);
  tie("creative", { ...DEFAULT_SERVER_DISCORD, guild: 20 });
  expect(await servers()).toEqual([[], [], []]);
  // The bot is not in it.
  tie("creative", { ...DEFAULT_SERVER_DISCORD, guild: id(40) });
  expect(await servers()).toEqual([[], [], []]);
});

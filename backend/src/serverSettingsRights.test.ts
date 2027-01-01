import { expect, test, vi } from "vitest";
import type { BotGuild } from "../../shared/bot.ts";
import type { Role } from "../../shared/contract.ts";
import type { ServerDiscord } from "../../shared/serverDiscord.ts";
import { filledApp } from "./testAccounts.ts";

// The general section is not built yet, but what only overall admins may change in it is decided. It is let through here and not saved.
vi.mock("./settings.ts", async (original) => {
  const real = await original<typeof import("./settings.ts")>();
  Object.assign(real.SECTIONS, { general: { first: { name: "", memory: 1, cpu: null }, check: (next: object) => next, tab: "general" } });
  return real;
});

const AT = "/api/servers/survival/settings";
const id = (n: number) => String(n).padStart(18, "1");
const guild = (n: number): BotGuild => ({ id: id(n), name: `Guild ${n}`, mayBan: true, mayGiveRoles: true, channels: [{ id: id(n + 1), name: "general", category: null, open: true }], roles: [{ id: id(n + 2), name: "Player", canGive: true, power: false }] });
const FORBIDDEN = [403, { error: "forbidden" }];

/** nora is admin of survival, carl only of creative, cora another owner. The bot is in 10 and 20, survival is tied to 10. */
async function filled() {
  const all = await filledApp();
  const { parts, fill, open } = all;
  const nora = await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  await fill.account("carl", { roles: { creative: "admin" } });
  await fill.account("cora", { coOwner: true });
  parts.sessions.change(() => parts.bot.setToken("a.bot.token"));
  parts.bot.report({ tokenSetAt: parts.bot.seen()!.tokenSetAt, state: "online", name: "Specula", applicationId: id(9), guilds: [guild(10), guild(20)], away: [] });
  const as = async (name: string) => {
    const page = open();
    await page.signIn(name);
    return { ...page, save: (changes: object) => page.call("PATCH", AT, changes) as Promise<[number, { discord: ServerDiscord }]> };
  };
  const adam = await as("adam");
  expect((await adam.save({ discord: { guild: id(10) } }))[0]).toBe(200);
  const kept = () => parts.db.prepare("SELECT (SELECT json_group_array(value) FROM settings) AS settings, (SELECT count(*) FROM activity) AS entries").get();
  const { change } = parts.sessions;
  /** Runs right between the gate and the change. */
  const between = (work: () => void) => vi.spyOn(parts.sessions, "change").mockImplementationOnce((then) => (work(), change(then)));
  return { ...all, ids: { ...all.ids, nora }, as, adam, kept, between };
}

test("an admin of the server saves everything in the Discord server that is tied, and can untie it", async () => {
  const { as } = await filled();
  const { save } = await as("nora");
  const mine = { channel: id(11), role: id(12), whitelist: false, giveRole: true, status: false };
  expect(await save({ join: { note: "off" }, discord: mine })).toMatchObject([200, { join: { note: "off" }, discord: { ...mine, guild: id(10) } }]);
  expect(await save({ discord: { guild: id(10), report: false } })).toMatchObject([200, { discord: { ...mine, guild: id(10), report: false } }]);
  expect(await save({ general: { name: "New" } })).toMatchObject([200, {}]);
  expect(await save({ discord: { guild: null } })).toMatchObject([200, { discord: { guild: null, channel: null, role: null } }]);
  expect(await save({ discord: { guild: null } })).toMatchObject([200, { discord: { guild: null } }]);
});

test("what only overall admins may is refused whole: nothing is saved, told or logged", async () => {
  const { as, adam, kept, parts } = await filled();
  const nora = await as("nora");
  const changed = vi.spyOn(parts.bot, "changed");
  const right = { join: { links: false }, discord: { status: false } };
  const refused = async (...all: { discord?: object; general?: object }[]) => {
    const [before, live] = [kept(), await adam.listen()];
    changed.mockClear();
    for (const wrong of all) {
      expect(await nora.save(wrong)).toEqual(FORBIDDEN);
      expect(await nora.save({ ...right, ...wrong, discord: { ...right.discord, ...wrong.discord } })).toEqual(FORBIDDEN);
    }
    expect([kept(), changed.mock.calls]).toEqual([before, []]);
    expect(live.heard().at(-1)?.type).toBe("ready");
    live.stream.destroy();
  };
  // The bot is in 20 and not in 30: the answer does not tell.
  const others = [{ discord: { guild: id(20) } }, { discord: { guild: id(30) } }, { discord: { guild: id(20), channel: id(21) } }];
  const ban = { discord: { ban: true } };
  await refused(...others, ban, { discord: { guild: null, ban: true } }, { general: { memory: 8 } }, { general: { cpu: 2 } }, { general: { name: "New", memory: 1 } });
  expect((await nora.save({ discord: { guild: null } }))[0]).toBe(200);
  // Not even the one from before.
  await refused(...others, { discord: { guild: id(10) } }, ban);
});

test("bans in the whole Discord server: its admin switches them off, not on", async () => {
  const { as, adam } = await filled();
  const { save } = await as("nora");
  await adam.save({ discord: { ban: true } });
  expect(await save({ discord: { status: false } })).toMatchObject([200, { discord: { ban: true, status: false } }]);
  expect(await save({ discord: { ban: true, report: false } })).toMatchObject([200, { discord: { ban: true, report: false } }]);
  expect(await save({ discord: { ban: false } })).toMatchObject([200, { discord: { ban: false } }]);
  expect(await save({ discord: { ban: true } })).toEqual(FORBIDDEN);
});

test("bans do not go along to another Discord server, only a save that switches them on for it has them there", async () => {
  const { as, adam } = await filled();
  const nora = await as("nora");
  const saved = async (page: typeof adam, discord: object) => {
    const [status, answer] = await page.save({ discord });
    return status === 200 ? [answer.discord.guild, answer.discord.ban] : status;
  };
  expect(await saved(adam, { ban: true })).toEqual([id(10), true]);
  expect(await saved(adam, { guild: id(20) })).toEqual([id(20), false]);
  expect(await saved(adam, { guild: id(10), ban: true })).toEqual([id(10), true]);
  // The same Discord server is no other one.
  expect(await saved(nora, { guild: id(10) })).toEqual([id(10), true]);
  // Untied it is off, whatever the save says, and tied again by someone else it stays off.
  expect(await saved(nora, { guild: null, ban: true })).toEqual([null, false]);
  expect(await saved(nora, { ban: true })).toBe(403);
  expect(await saved(adam, { ban: true })).toEqual([null, false]);
  expect(await saved(adam, { guild: id(10) })).toEqual([id(10), false]);
  expect(await saved(nora, { ban: true })).toBe(403);
  expect(await saved(nora, { guild: id(10), ban: true })).toBe(403);
});

test("two at once: who keeps bans on for the old Discord server does not have them in the new one", async () => {
  for (const ban of [{ ban: true }, { guild: id(10), ban: true }]) {
    const { as, adam, between, parts } = await filled();
    const nora = await as("nora");
    await adam.save({ discord: { ban: true } });
    // An overall admin is faster, and what a move writes is what the rule gives.
    between(() => void parts.db.prepare("UPDATE settings SET value = json_set(value, '$.guild', ?, '$.ban', json('false')) WHERE section = 'discord'").run(id(20)));
    expect(await nora.save({ discord: ban })).toEqual(FORBIDDEN);
    await adam.save({ discord: { guild: id(10), ban: true } });
    const answers = await Promise.all([adam.save({ discord: { guild: id(20) } }), nora.save({ discord: ban })]);
    expect(answers[0][0]).toBe(200);
    expect((await adam.call("GET", AT))[1]).toMatchObject({ discord: { guild: id(20), ban: false } });
  }
});

test("overall admins and both kinds of owners may all of it", async () => {
  const { as } = await filled();
  for (const name of ["adam", "cora", "olivia"]) {
    const { save } = await as(name);
    expect([name, ...(await save({ general: { memory: 8, cpu: 2 }, discord: { guild: id(20), ban: true } }))]).toMatchObject([name, 200, { discord: { guild: id(20), ban: true } }]);
    expect([name, ...(await save({ discord: { guild: id(10), ban: false } }))]).toMatchObject([name, 200, { discord: { guild: id(10), ban: false } }]);
  }
});

test("the saved Discord server counts as it is in the change", async () => {
  const { as, parts, between } = await filled();
  const { save } = await as("nora");
  // An overall admin is faster.
  between(() => parts.db.exec(`UPDATE settings SET value = json_set(value, '$.guild', '${id(20)}') WHERE section = 'discord'`));
  expect(await save({ discord: { guild: id(10), status: false } })).toEqual(FORBIDDEN);
  expect(await save({ discord: { guild: id(20) } })).toMatchObject([200, { discord: { guild: id(20) } }]);
});

test("who asks counts as they are in the change, not as they came", async () => {
  const { as, adam, ids, parts, kept, between } = await filled();
  const nora = await as("nora");
  const role = (account: string, name: Role) => parts.db.prepare("INSERT INTO roles VALUES (?, 'survival', ?) ON CONFLICT DO UPDATE SET role = excluded.role").run(account, name);
  const before = kept();
  between(() => role(ids.nora, "moderator"));
  expect(await nora.save({ join: { links: false } })).toEqual(FORBIDDEN);
  between(() => parts.db.prepare("DELETE FROM roles WHERE account = ? AND server = 'survival'").run(ids.nora));
  role(ids.nora, "admin");
  expect(await nora.save({ join: { links: false } })).toEqual([404, { error: "unknown" }]);
  // From overall admin to admin of only this server: still let in, but with less.
  for (const wrong of [{ discord: { guild: id(20) } }, { discord: { ban: true } }, { general: { memory: 8 } }]) {
    parts.db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(ids.adam);
    between(() => {
      parts.db.prepare("UPDATE accounts SET admin = 0 WHERE id = ?").run(ids.adam);
      role(ids.adam, "admin");
    });
    expect(await adam.save(wrong)).toEqual(FORBIDDEN);
  }
  expect(kept()).toEqual(before);
});

test("an admin of only another server is a stranger here, and hears nothing of it", async () => {
  const { as, kept } = await filled();
  const [nora, carl] = [await as("nora"), await as("carl")];
  const before = kept();
  for (const answer of [await carl.call("GET", AT), await carl.save({ join: { links: false } }), await carl.call("GET", "/api/servers/invented/settings")]) expect(answer).toEqual([404, { error: "unknown" }]);
  expect(kept()).toEqual(before);
  const pages = [await nora.listen(), await carl.listen()];
  const heard = () => pages.map((page) => page.heard().map(({ type }) => type)).map((all) => all.slice(all.indexOf("ready") + 1));
  await nora.save({ join: { links: false } });
  await vi.waitFor(() => expect(heard()).toEqual([["settings", "server"], []]));
  // Her role here counts nothing where she is only a helper.
  expect(await nora.call("GET", "/api/servers/creative/settings")).toEqual(FORBIDDEN);
});
